import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';

const ALLOWED_DOC_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/csv',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const ALLOWED_MEDIA_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
]);

const embeddingCache = new Map<string, number[]>();
const MAX_EMBEDDING_CACHE = 500;

function getRequiredApiKey(): string {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error('GEMINI_API_KEY belum dikonfigurasi pada Secrets server.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 503;
    err.code = 'GEMINI_API_KEY_MISSING';
    throw err;
  }
  return apiKey;
}

function getStandardAi(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: getRequiredApiKey(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getDecisionsAi(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: getRequiredApiKey(),
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function normalizeUpstreamError(err: unknown): {
  status: number;
  error: string;
  message: string;
} {
  const anyErr = err as {
    statusCode?: number;
    status?: number;
    code?: string;
    message?: string;
  };
  const msg = String(anyErr?.message || err || 'Terjadi kesalahan pada layanan Gemini.');
  const rawStatus = Number(anyErr?.statusCode || anyErr?.status || 0);
  if (anyErr?.code === 'GEMINI_API_KEY_MISSING') {
    return { status: 503, error: 'GEMINI_API_KEY_MISSING', message: msg };
  }
  if (rawStatus >= 400 && rawStatus < 600) {
    return { status: rawStatus, error: anyErr?.code || 'GEMINI_API_ERROR', message: msg };
  }
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return {
      status: 403,
      error: 'GEMINI_PERMISSION_DENIED',
      message: 'Akses Gemini API ditolak. Periksa GEMINI_API_KEY pada Settings > Secrets.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      error: 'GEMINI_QUOTA_EXCEEDED',
      message: 'Kuota permintaan Gemini sedang penuh. Coba lagi beberapa saat lagi.',
    };
  }
  if (msg.includes('400') || msg.includes('INVALID_ARGUMENT') || msg.includes('safety')) {
    return {
      status: 400,
      error: 'GEMINI_INVALID_REQUEST',
      message: msg,
    };
  }
  return {
    status: 502,
    error: 'GEMINI_UPSTREAM_ERROR',
    message: msg,
  };
}

function stripBase64Prefix(raw: string): string {
  const trimmed = String(raw || '').trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1).trim();
  }
  return trimmed;
}

function inferMimeType(fileName: string, providedMime: string): string {
  const cleanMime = String(providedMime || '').split(';')[0].trim().toLowerCase();
  if (ALLOWED_DOC_MIME_TYPES.has(cleanMime)) return cleanMime;
  const ext = path.extname(fileName || '').toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (ext === '.xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (ext === '.pptx') return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  if (ext === '.txt') return 'text/plain';
  if (ext === '.csv') return 'text/csv';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return cleanMime;
}

export interface AnalyzeDocRequest {
  fileName: string;
  mimeType: string;
  dataBase64: string;
  question?: string;
  extractQuestionCount?: number;
}

export async function analyzeUploadedDocument(input: AnalyzeDocRequest) {
  const fileName = String(input.fileName || 'dokumen').slice(0, 200);
  const mimeType = inferMimeType(fileName, input.mimeType);
  if (!ALLOWED_DOC_MIME_TYPES.has(mimeType)) {
    const err = new Error(
      `Tipe berkas tidak didukung (${mimeType || 'tidak diketahui'}). Gunakan PDF, DOCX, XLSX, PPTX, TXT, CSV, atau gambar PNG/JPG.`
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 400;
    err.code = 'UNSUPPORTED_MIME_TYPE';
    throw err;
  }

  const cleanB64 = stripBase64Prefix(input.dataBase64);
  if (!cleanB64) {
    const err = new Error('Konten berkas base64 kosong.') as Error & { statusCode?: number; code?: string };
    err.statusCode = 400;
    err.code = 'EMPTY_FILE';
    throw err;
  }

  const buf = Buffer.from(cleanB64, 'base64');
  const maxBytes = 35 * 1024 * 1024;
  if (buf.byteLength === 0 || buf.byteLength > maxBytes) {
    const err = new Error('Ukuran berkas harus antara 1 byte hingga 35 MB.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 400;
    err.code = 'INVALID_FILE_SIZE';
    throw err;
  }

  const ai = getStandardAi();
  const questionCount = Math.min(Math.max(Number(input.extractQuestionCount) || 0, 0), 8);
  const userQuestion = String(input.question || '').trim().slice(0, 1200);

  const instructionLines = [
    `Analisis berkas "${fileName}" (${mimeType}) secara akurat dalam Bahasa Indonesia.`,
    '1. Buat ringkasan eksekutif yang jelas dan padat (summary).',
    '2. Ekstrak 5-10 poin kunci paling penting (keyPoints).',
    '3. Ekstrak data terstruktur penting dari dokumen ke dalam daftar field/value/category (structuredData) seperti topik utama, kompetensi, angka kunci, atau istilah penting.',
    userQuestion
      ? `4. Jawab pertanyaan pengguna berikut secara faktual dan hanya berdasar isi dokumen: "${userQuestion}" (masukkan ke answerToQuestion).`
      : '4. Jika ada kesimpulan atau rekomendasi tindak lanjut belajar/asesmen dari dokumen, tuliskan singkat pada answerToQuestion.',
    questionCount > 0
      ? `5. Susun ${questionCount} butir soal HOTS/AKM bertipe PG_SINGLE atau ANALYTICAL yang bersumber langsung dari dokumen ke dalam draftQuestions, lengkap dengan stimulus, prompt, 4 opsi (untuk PG_SINGLE), correctIndex (0..3), dan explanation.`
      : '5. Kembalikan array draftQuestions kosong jika tidak diminta membuat draf soal.',
  ];

  let tempFilePath = '';
  let uploadedFileName = '';
  try {
    let filePart: Record<string, unknown>;
    if (buf.byteLength > 12 * 1024 * 1024) {
      const safeExt = path.extname(fileName).replace(/[^a-zA-Z0-9.]/g, '') || '.bin';
      tempFilePath = path.join(os.tmpdir(), `cbt_doc_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${safeExt}`);
      fs.writeFileSync(tempFilePath, buf);
      const uploaded = await ai.files.upload({
        file: tempFilePath,
        config: { mimeType, displayName: fileName },
      });
      uploadedFileName = String(uploaded.name || '');
      filePart = {
        fileData: {
          fileUri: uploaded.uri,
          mimeType: uploaded.mimeType || mimeType,
        },
      };
    } else {
      filePart = {
        inlineData: {
          mimeType,
          data: cleanB64,
        },
      };
    }

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [filePart as any, { text: instructionLines.join('\n') }],
      },
      config: {
        systemInstruction:
          'Anda adalah analis dokumen pendidikan dan penyusun asesmen AKM/HOTS. Selalu jawab dengan fakta yang terdapat pada dokumen terlampir dalam format JSON valid.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING, description: 'Ringkasan komprehensif isi dokumen.' },
            keyPoints: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Poin-poin utama dari dokumen.',
            },
            structuredData: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  field: { type: Type.STRING },
                  value: { type: Type.STRING },
                  category: { type: Type.STRING },
                },
                required: ['field', 'value', 'category'],
              },
            },
            answerToQuestion: {
              type: Type.STRING,
              description: 'Jawaban grounded terhadap pertanyaan pengguna.',
            },
            draftQuestions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  type: { type: Type.STRING },
                  stimulus: { type: Type.STRING },
                  prompt: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  correctIndex: { type: Type.INTEGER },
                  explanation: { type: Type.STRING },
                },
                required: ['type', 'stimulus', 'prompt', 'options', 'correctIndex', 'explanation'],
              },
            },
          },
          required: ['summary', 'keyPoints', 'structuredData', 'answerToQuestion', 'draftQuestions'],
        },
      },
    });

    const rawText = String(response.text || '').trim();
    if (!rawText) {
      throw new Error('Model tidak mengembalikan hasil analisis.');
    }
    const parsed = JSON.parse(rawText);
    return {
      fileName,
      mimeType,
      summary: String(parsed.summary || ''),
      keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints.map((x: unknown) => String(x)).slice(0, 30) : [],
      structuredData: Array.isArray(parsed.structuredData) ? parsed.structuredData : [],
      answerToQuestion: String(parsed.answerToQuestion || ''),
      draftQuestions: Array.isArray(parsed.draftQuestions) ? parsed.draftQuestions : [],
    };
  } finally {
    if (tempFilePath && fs.existsSync(tempFilePath)) {
      try {
        fs.unlinkSync(tempFilePath);
      } catch {
        // ignore temp cleanup failure
      }
    }
    if (uploadedFileName) {
      try {
        await ai.files.delete({ name: uploadedFileName });
      } catch {
        // ignore file API cleanup failure
      }
    }
  }
}

export interface DecisionRequestPayload {
  mode: 'question_audit' | 'answer_rubric' | 'custom';
  stimulus?: string;
  prompt?: string;
  questionType?: string;
  explanation?: string;
  studentAnswer?: string;
  rubricLevels?: string[];
  inputText?: string;
  imageBase64?: string;
  imageMimeType?: string;
  customQuestions?: Record<
    string,
    | {
        type: 'noul';
        instructions: string;
        criteria?: { true_description: string; false_description: string };
      }
    | { type: 'choice'; instructions: string; criteria: Record<string, string> }
    | { type: 'score'; instructions: string; criteria: string[] }
  >;
}

export async function evaluateWithDecisionsApi(payload: DecisionRequestPayload) {
  const decisionsAi = getDecisionsAi();
  const mode = payload.mode || 'question_audit';
  const inputBlocks: Array<Record<string, unknown>> = [];

  if (mode === 'question_audit') {
    const qData = {
      type: String(payload.questionType || 'PG_SINGLE'),
      stimulus: String(payload.stimulus || '').slice(0, 6000),
      prompt: String(payload.prompt || '').slice(0, 3000),
      explanation: String(payload.explanation || '').slice(0, 3000),
    };
    if (!qData.prompt.trim()) {
      const err = new Error('Teks pertanyaan soal wajib diisi untuk evaluasi Decisions API.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }
    inputBlocks.push({ type: 'text', text: JSON.stringify(qData) });
  } else if (mode === 'answer_rubric') {
    const ansData = {
      question_prompt: String(payload.prompt || '').slice(0, 3000),
      reference_explanation: String(payload.explanation || '').slice(0, 3000),
      student_answer: String(payload.studentAnswer || '').slice(0, 4000),
    };
    if (!ansData.question_prompt.trim() || !ansData.student_answer.trim()) {
      const err = new Error('Pertanyaan dan jawaban siswa wajib diisi untuk penilaian rubrik.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }
    inputBlocks.push({ type: 'text', text: JSON.stringify(ansData) });
  } else {
    const rawText = String(payload.inputText || '').trim();
    if (!rawText) {
      const err = new Error('Teks input wajib diisi.') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }
    inputBlocks.push({ type: 'text', text: rawText.slice(0, 12000) });
  }

  if (payload.imageBase64) {
    const imgMime = String(payload.imageMimeType || 'image/png').split(';')[0].trim().toLowerCase();
    if (['image/png', 'image/jpeg', 'image/webp'].includes(imgMime)) {
      inputBlocks.push({
        type: 'text',
        text: '\nLampiran gambar terkait:',
      });
      inputBlocks.push({
        type: 'image',
        data: stripBase64Prefix(payload.imageBase64),
        mime_type: imgMime,
        resolution: 'low',
      });
    }
  }

  const defaultRubric = [
    '0 - Tidak relevan atau tidak menjawab substansi pertanyaan.',
    '1 - Jawaban parsial, konsep utama belum tepat atau tanpa penalaran.',
    '2 - Jawaban cukup tepat namun argumen/bukti pendukung masih kurang lengkap.',
    '3 - Jawaban komprehensif, logis, akurat, dan didukung penalaran HOTS yang kuat.',
  ];

  let questions: Record<string, any>;
  if (mode === 'question_audit') {
    questions = {
      is_hots: {
        type: 'noul',
        instructions:
          'Does this exam question demand Higher-Order Thinking Skills (analysis, evaluation, synthesis, or multi-step reasoning) rather than pure memorization?',
        criteria: {
          true_description: 'Requires analyzing stimulus, comparing evidence, inferring, or evaluating.',
          false_description: 'Pure factual recall or direct definition lookup.',
        },
      },
      is_clear_unambiguous: {
        type: 'noul',
        instructions: 'Is the question prompt clear, self-contained, and free of obvious ambiguity?',
        criteria: {
          true_description: 'Question and context give enough information to reason cleanly.',
          false_description: 'Missing context, contradictory, or ambiguous wording.',
        },
      },
      bloom_level: {
        type: 'choice',
        instructions: 'Which Bloom cognitive taxonomy level best describes this question?',
        criteria: {
          c1_c2_recall: 'Remembering facts or basic comprehension.',
          c3_application: 'Applying a known procedure or formula to a routine case.',
          c4_analysis: 'Breaking down relationships, interpreting data, or comparing perspectives.',
          c5_evaluation: 'Judging validity, critiquing claims, or defending decisions with evidence.',
          c6_creation: 'Designing solutions, hypotheses, or original syntheses.',
        },
      },
      akm_domain: {
        type: 'choice',
        instructions: 'Which Indonesian AKM / curriculum domain best fits this question?',
        criteria: {
          literasi_membaca: 'Reading literacy, text comprehension, argumentation, or language.',
          numerasi: 'Quantitative reasoning, math, data interpretation, or algebraic logic.',
          sains_teknologi: 'Natural sciences, physics, biology, chemistry, or technology.',
          sosial_humaniora: 'Social studies, civics, history, geography, or economics.',
          other: 'Outside the four domains above.',
        },
      },
      quality_rubric: {
        type: 'score',
        instructions: 'Rate the overall AKM/HOTS pedagogical quality of this question from lowest to highest.',
        criteria: [
          'Lemah: terlalu dangkal, ambigu, atau tidak memiliki stimulus bermakna.',
          'Cukup: jelas dipahami namun masih dominan hafalan/prosedur rutin.',
          'Baik: mendorong penalaran dengan konteks atau stimulus yang relevan.',
          'Unggul: stimulus kaya konteks, menantang HOTS (C4-C6), dan sangat terstruktur.',
        ],
      },
    };
  } else if (mode === 'answer_rubric') {
    const criteria =
      Array.isArray(payload.rubricLevels) && payload.rubricLevels.length >= 2 && payload.rubricLevels.length <= 10
        ? payload.rubricLevels.map((s) => String(s).trim()).filter(Boolean)
        : defaultRubric;
    questions = {
      addresses_prompt: {
        type: 'noul',
        instructions: 'Does `student_answer` directly address `question_prompt` accurately?',
        criteria: {
          true_description: 'Directly answers the question with relevant concepts.',
          false_description: 'Off-topic, blank substance, or completely incorrect.',
        },
      },
      mastery_tier: {
        type: 'choice',
        instructions: 'Which mastery tier best classifies `student_answer` relative to `reference_explanation`?',
        criteria: {
          belum_memahami: 'Major misconceptions or missing core concepts.',
          parsial: 'Captures part of the idea but misses key reasoning.',
          kompeten: 'Correct core explanation with minor gaps.',
          mahir: 'Thorough, accurate, and well-reasoned response.',
        },
      },
      rubric_score: {
        type: 'score',
        instructions: 'Score `student_answer` on the ordered mastery rubric against `question_prompt` and `reference_explanation`.',
        criteria,
      },
    };
  } else {
    if (!payload.customQuestions || Object.keys(payload.customQuestions).length === 0) {
      const err = new Error('Daftar pertanyaan Decisions tidak boleh kosong.') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }
    const sanitized: Record<string, any> = {};
    for (const [key, q] of Object.entries(payload.customQuestions)) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(key)) {
        const err = new Error(`Kunci pertanyaan Decisions tidak valid: ${key}`) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
      }
      sanitized[key] = q;
    }
    questions = sanitized;
  }

  const response = await decisionsAi.decisions.create({
    model: 'gemini-decision-1',
    input: inputBlocks as any,
    questions,
  });

  if (!response.answers || Object.keys(response.answers).length === 0) {
    const feedback = response.prompt_feedback ? JSON.stringify(response.prompt_feedback) : 'tanpa detail';
    const err = new Error(`Evaluasi Decisions API tidak menghasilkan jawaban (${feedback}).`) as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const normalizedScores: Record<string, { score: number; maxIndex: number; percent: number; topLabel?: string }> = {};
  for (const [k, ans] of Object.entries(response.answers)) {
    if (ans && ans.type === 'score') {
      const legendKeys = Object.keys(ans.legend || {});
      const maxIdx = Math.max(legendKeys.length - 1, 1);
      const topEntry = Object.entries(ans.probabilities || {}).sort(([, a], [, b]) => b - a)[0]?.[0];
      normalizedScores[k] = {
        score: ans.score,
        maxIndex: maxIdx,
        percent: Math.round((ans.score / maxIdx) * 100),
        topLabel: topEntry ? ans.legend[topEntry] : undefined,
      };
    }
  }

  return {
    mode,
    answers: response.answers,
    normalizedScores,
    usage: response.usage || null,
  };
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function cacheEmbedding(key: string, vec: number[]): void {
  if (embeddingCache.size >= MAX_EMBEDDING_CACHE) {
    const firstKey = embeddingCache.keys().next().value;
    if (firstKey !== undefined) embeddingCache.delete(firstKey);
  }
  embeddingCache.set(key, vec);
}

export interface SemanticMatchCandidate {
  id: string;
  title: string;
  text: string;
  meta?: Record<string, unknown>;
}

export interface SemanticMatchPayload {
  queryText?: string;
  queryMedia?: {
    mimeType: string;
    dataBase64: string;
  };
  candidates: SemanticMatchCandidate[];
  topK?: number;
}

export async function semanticSearchAndMatch(payload: SemanticMatchPayload) {
  const queryText = String(payload.queryText || '').trim().slice(0, 4000);
  const queryMedia = payload.queryMedia;
  const queryContents: Array<string | { inlineData: { mimeType: string; data: string } }> = [];

  if (queryText) {
    queryContents.push(queryText);
  }
  if (queryMedia?.dataBase64) {
    const mediaMime = String(queryMedia.mimeType || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_MEDIA_MIME_TYPES.has(mediaMime)) {
      const err = new Error(
        `Tipe media kueri tidak didukung (${mediaMime}). Gunakan PNG/JPG/WEBP atau audio MP3/WAV/OGG/WEBM.`
      ) as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }
    queryContents.push({
      inlineData: {
        mimeType: mediaMime,
        data: stripBase64Prefix(queryMedia.dataBase64),
      },
    });
  }

  if (queryContents.length === 0) {
    const err = new Error('Masukkan teks pencarian atau unggah gambar/audio referensi.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const candidates = Array.isArray(payload.candidates) ? payload.candidates.slice(0, 80) : [];
  if (candidates.length === 0) {
    return { matches: [], totalCandidates: 0 };
  }

  const ai = getStandardAi();

  const queryEmbedRes = await ai.models.embedContent({
    model: 'gemini-embedding-2',
    contents: queryContents.length === 1 && typeof queryContents[0] === 'string'
      ? queryContents[0]
      : queryContents,
  });

  const queryVectors = (queryEmbedRes.embeddings || [])
    .map((e) => e.values || [])
    .filter((v) => v.length > 0);
  if (queryVectors.length === 0) {
    throw new Error('Gagal menghasilkan vektor embedding untuk kueri.');
  }

  // Combine multimodal query embeddings if both text and media were supplied
  const dim = queryVectors[0].length;
  const combinedQueryVec = new Array<number>(dim).fill(0);
  for (const vec of queryVectors) {
    for (let i = 0; i < dim; i++) {
      combinedQueryVec[i] += vec[i] || 0;
    }
  }
  for (let i = 0; i < dim; i++) {
    combinedQueryVec[i] /= queryVectors.length;
  }

  const missingCandidates: Array<{ index: number; hash: string; text: string }> = [];
  const candidateVectors: Array<number[] | null> = new Array(candidates.length).fill(null);

  candidates.forEach((c, idx) => {
    const combinedText = `${String(c.title || '')}\n${String(c.text || '')}`.trim().slice(0, 4000);
    const hash = crypto.createHash('sha256').update(combinedText).digest('hex');
    const cached = embeddingCache.get(hash);
    if (cached) {
      candidateVectors[idx] = cached;
    } else {
      missingCandidates.push({ index: idx, hash, text: combinedText || 'kosong' });
    }
  });

  const BATCH_SIZE = 20;
  for (let i = 0; i < missingCandidates.length; i += BATCH_SIZE) {
    const chunk = missingCandidates.slice(i, i + BATCH_SIZE);
    const batchRes = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: chunk.map((item) => item.text),
    });
    const embeddings = batchRes.embeddings || [];
    chunk.forEach((item, j) => {
      const vec = embeddings[j]?.values || [];
      if (vec.length > 0) {
        cacheEmbedding(item.hash, vec);
        candidateVectors[item.index] = vec;
      }
    });
  }

  const topK = Math.min(Math.max(Number(payload.topK) || 10, 1), candidates.length);
  const scored = candidates
    .map((c, idx) => {
      const vec = candidateVectors[idx];
      const sim = vec ? cosineSimilarity(combinedQueryVec, vec) : 0;
      return {
        id: String(c.id),
        title: String(c.title || ''),
        text: String(c.text || ''),
        meta: c.meta || {},
        similarity: Number(sim.toFixed(4)),
        matchPercent: Math.max(0, Math.min(100, Math.round(sim * 100))),
      };
    })
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, topK);

  return {
    matches: scored,
    totalCandidates: candidates.length,
    queryDimensions: dim,
  };
}
