export interface SeedSettings {
  schoolName: string;
  academicYear: string;
  schoolAddress: string;
  principalName: string;
  principalNip: string;
  coordinatorName: string;
  kkm: number;
  maxViolations: number;
  showScoreToStudent: boolean;
  showKeyToStudent: boolean;
  globalToken: string;
  siteTitle: string;
  siteIcon: string;
  faviconUrl: string;
  showDemoQuickAccess?: boolean;
  subjects?: string[];
  settingsUpdatedAt?: string;
  cloudSyncVersion?: string;
  dataUpdatedAtMs?: number;
}

export const DEFAULT_SUBJECTS: string[] = [
  'Literasi & Numerasi (AKM)',
  'Bahasa Indonesia',
  'Matematika',
  'Bahasa Inggris',
  'IPA Terpadu',
  'Fisika',
  'Kimia',
  'Biologi',
  'IPS Terpadu',
  'Ekonomi',
  'Sosiologi',
  'Geografi',
  'Sejarah Indonesia',
  'Pendidikan Pancasila (PKn)',
  'Pendidikan Agama',
  'Informatika',
  'PJOK',
  'Seni Budaya'
];

export type UserRole = 'admin' | 'guru' | 'proktor' | 'pengawas' | 'student';

export interface SeedUser {
  id: string;
  role: UserRole;
  roles?: UserRole[];
  username: string;
  defaultPlainPassword?: string;
  pin?: string;
  name: string;
  nis: string;
  nisn: string;
  className: string;
  noAbsen?: string;
  tempatLahir?: string;
  tanggalLahir?: string;
  email?: string;
  foto?: string;
  alamat?: string;
  noHp?: string;
  jenisKelamin?: string;
  statusSiswa?: string;
  waliKelas?: string;
  guruBk?: string;
  tahunAjaran?: string;
  category: string;
  ruang?: string;
  sesi?: string;
  extraTimePct: number;
  assignedPackages: string[];
}

export function createSeedSettings(): SeedSettings {
  return {
    schoolName: 'SMA Negeri 1 Harapan Nusantara',
    academicYear: '2026/2027',
    schoolAddress: 'Jl. Pendidikan No. 45, Kota Cendekia 40115',
    principalName: 'Drs. H. Hendrawan Wijaya, M.Pd.',
    principalNip: '19680514 199403 1 007',
    coordinatorName: 'Prof. Ratna Kusuma, M.Kom.',
    kkm: 75,
    maxViolations: 3,
    showScoreToStudent: true,
    showKeyToStudent: true,
    globalToken: 'AKM26X',
    siteTitle: 'CBT Adaptif AKM & HOTS — Platform Asesmen Digital Sekolah',
    siteIcon: '',
    faviconUrl: '',
    showDemoQuickAccess: true,
    subjects: [...DEFAULT_SUBJECTS]
  };
}

export function createSeedUsers(): SeedUser[] {
  return [
    {
      id: 'adm_1',
      role: 'admin',
      username: 'admin',
      name: 'Prof. Ratna Kusuma, M.Kom.',
      nis: '-',
      nisn: '-',
      className: 'Koordinator CBT',
      category: 'Admin',
      extraTimePct: 0,
      assignedPackages: []
    },
    {
      id: 'stu_1',
      role: 'student',
      username: '24001',
      defaultPlainPassword: '0081234501',
      pin: '0081234501',
      name: 'Ahmad Fadhil Pratama',
      nis: '24001',
      nisn: '0081234501',
      className: 'XII IPA 1',
      noAbsen: '01',
      tempatLahir: 'Bandung',
      tanggalLahir: '2008-04-12',
      email: 'ahmad.fadhil@sman1hn.sch.id',
      foto: '',
      alamat: 'Jl. Merdeka No. 18, Kel. Sukamaju, Kota Cendekia',
      noHp: '081234567801',
      jenisKelamin: 'Laki-laki',
      statusSiswa: 'Aktif',
      waliKelas: 'Dra. Sri Wahyuni, M.Pd.',
      guruBk: 'Rina Marlina, S.Psi.',
      tahunAjaran: '2026/2027',
      category: 'Saintek',
      extraTimePct: 0,
      assignedPackages: ['pkg_saintek', 'pkg_akm']
    },
    {
      id: 'stu_2',
      role: 'student',
      username: '24002',
      defaultPlainPassword: '0081234502',
      pin: '0081234502',
      name: 'Nadia Putri Maharani',
      nis: '24002',
      nisn: '0081234502',
      className: 'XII IPS 1',
      noAbsen: '14',
      tempatLahir: 'Yogyakarta',
      tanggalLahir: '2008-07-23',
      email: 'nadia.putri@sman1hn.sch.id',
      foto: '',
      alamat: 'Jl. Kenanga Indah Blok C-4, Kota Cendekia',
      noHp: '081234567802',
      jenisKelamin: 'Perempuan',
      statusSiswa: 'Aktif',
      waliKelas: 'Drs. Agus Salim',
      guruBk: 'Rina Marlina, S.Psi.',
      tahunAjaran: '2026/2027',
      category: 'Soshum',
      extraTimePct: 0,
      assignedPackages: ['pkg_soshum', 'pkg_akm']
    },
    {
      id: 'stu_3',
      role: 'student',
      username: '24003',
      defaultPlainPassword: '0081234503',
      pin: '0081234503',
      name: 'Bagas Saputra Wijaya',
      nis: '24003',
      nisn: '0081234503',
      className: 'XII IPA 2',
      noAbsen: '06',
      tempatLahir: 'Semarang',
      tanggalLahir: '2008-02-19',
      email: 'bagas.saputra@sman1hn.sch.id',
      foto: '',
      alamat: 'Perum Griya Asri No. 22, Kota Cendekia',
      noHp: '081234567803',
      jenisKelamin: 'Laki-laki',
      statusSiswa: 'Aktif',
      waliKelas: 'Hendra Gunawan, S.Pd.',
      guruBk: 'Dian Permata, S.Pd.',
      tahunAjaran: '2026/2027',
      category: 'Remedial',
      extraTimePct: 25,
      assignedPackages: ['pkg_remedial', 'pkg_akm']
    },
    {
      id: 'stu_4',
      role: 'student',
      username: '24004',
      defaultPlainPassword: '0081234504',
      pin: '0081234504',
      name: 'Citra Ayu Lestari',
      nis: '24004',
      nisn: '0081234504',
      className: 'XII IPS 2',
      noAbsen: '09',
      tempatLahir: 'Surabaya',
      tanggalLahir: '2008-11-05',
      email: 'citra.ayu@sman1hn.sch.id',
      foto: '',
      alamat: 'Jl. Melati Raya No. 7, Kota Cendekia',
      noHp: '081234567804',
      jenisKelamin: 'Perempuan',
      statusSiswa: 'Aktif',
      waliKelas: 'Nurul Hidayah, M.Pd.',
      guruBk: 'Dian Permata, S.Pd.',
      tahunAjaran: '2026/2027',
      category: 'Akomodasi Khusus',
      extraTimePct: 50,
      assignedPackages: ['pkg_soshum']
    }
  ];
}

export function createSeedPackages() {
  return [
    {
      id: 'pkg_akm',
      title: 'Asesmen Kompetensi Minimum (AKM) Literasi & Numerasi',
      subject: 'Literasi & Numerasi (AKM)',
      category: 'Umum / AKM',
      duration: 40,
      description: 'Mengukur penalaran literasi membaca teks informasi/sastra dan numerasi terapan berbasis konteks kehidupan sehari-hari.',
      tokenMode: 'global',
      customToken: 'AKM101',
      startTime: '06:00',
      endTime: '23:59',
      launched: true
    },
    {
      id: 'pkg_saintek',
      title: 'Ujian Peminatan Saintek',
      subject: 'IPA Terpadu',
      category: 'Saintek',
      duration: 45,
      description: 'Evaluasi penguasaan konsep HOTS Fisika, Biologi, Kimia, dan Matematika Peminatan IPA.',
      tokenMode: 'global',
      customToken: 'SAI202',
      startTime: '06:00',
      endTime: '23:59',
      launched: true
    },
    {
      id: 'pkg_soshum',
      title: 'Ujian Peminatan Soshum',
      subject: 'IPS Terpadu',
      category: 'Soshum',
      duration: 45,
      description: 'Asesmen penalaran Ekonomi, Sosiologi, Geografi, dan Sejarah Indonesia berbasis studi kasus.',
      tokenMode: 'global',
      customToken: 'SOS303',
      startTime: '06:00',
      endTime: '23:59',
      launched: true
    },
    {
      id: 'pkg_remedial',
      title: 'Program Penguatan & Remedial Konsep Dasar',
      subject: 'Matematika',
      category: 'Remedial',
      duration: 40,
      description: 'Paket penguatan esensial numerasi dasar, literasi paragraf, logika himpunan, dan manajemen finansial.',
      tokenMode: 'global',
      customToken: 'REM404',
      startTime: '06:00',
      endTime: '23:59',
      launched: true
    }
  ];
}

export function createSeedQuestions() {
  return [
    {
      id: 'q_akm_1',
      packageId: 'pkg_akm',
      type: 'PG_SINGLE',
      stimulus: '',
      prompt: 'Koperasi sekolah memberikan promo "Diskon 20% + Tambahan 10%" untuk paket buku persiapan ujian seharga Rp150.000. Tambahan diskon 10% dihitung dari harga setelah diskon pertama. Berapa rupiah yang harus dibayar siswa?',
      options: ['Rp105.000', 'Rp108.000', 'Rp110.000', 'Rp112.500', 'Rp120.000'],
      answer: 1,
      explanation: 'Harga setelah diskon 20% = Rp150.000 × 80% = Rp120.000. Tambahan diskon 10% dari Rp120.000 adalah Rp12.000, sehingga harga akhir = Rp120.000 - Rp12.000 = Rp108.000.'
    },
    {
      id: 'q_akm_2',
      packageId: 'pkg_akm',
      type: 'PG_COMPLEX',
      stimulus: '',
      prompt: 'Ekonomi sirkular mendorong penggunaan kembali material melalui perbaikan, daur ulang, dan perancangan produk tahan lama. Pilih SEMUA pernyataan yang merupakan dampak langsung penerapan ekonomi sirkular di lingkungan sekolah:',
      options: [
        'Volume sampah plastik sekali pakai di kantin berkurang signifikan',
        'Kebutuhan bahan baku baru meningkat drastis setiap semester',
        'Tercipta budaya reparasi dan guna ulang barang layak pakai',
        'Emisi karbon dari proses pembuangan limbah dapat ditekan',
        'Ketergantungan penuh pada tempat pembuangan akhir (TPA) bertambah'
      ],
      answer: [0, 2, 3],
      explanation: 'Ekonomi sirkular menekan sampah sekali pakai (A), mendorong budaya perbaikan/guna ulang (C), serta menurunkan emisi dari TPA (D). Opsi B dan E justru bertentangan dengan prinsip sirkular.'
    },
    {
      id: 'q_akm_3',
      packageId: 'pkg_akm',
      type: 'TRUE_FALSE',
      stimulus: 'Data pengguna bus sekolah terpadu selama 3 tahun: Tahun 2024 sebanyak 400 siswa, Tahun 2025 sebanyak 520 siswa, dan Tahun 2026 sebanyak 650 siswa.',
      prompt: 'Tentukan apakah setiap pernyataan berikut Benar atau Salah berdasarkan data di atas:',
      statements: [
        { text: 'Persentase kenaikan pengguna dari 2024 ke 2025 adalah 30%.', answer: true },
        { text: 'Pertambahan jumlah siswa pada 2025–2026 lebih kecil dibanding 2024–2025.', answer: false },
        { text: 'Rata-rata pengguna bus sekolah selama 3 tahun tersebut adalah 523,3 siswa.', answer: true }
      ],
      explanation: '2024→2025 naik 120/400 = 30% (Benar). 2025→2026 naik 130 siswa, lebih besar dari 120 (Salah). Rata-rata = (400+520+650)/3 = 1570/3 ≈ 523,3 (Benar).'
    },
    {
      id: 'q_akm_4',
      packageId: 'pkg_akm',
      type: 'MATCHING',
      stimulus: '',
      prompt: 'Pasangkan jenis majas di kolom kiri dengan contoh kalimat yang paling tepat di kolom kanan:',
      pairs: [
        { left: 'Personifikasi', right: 'Angin malam berbisik lembut di balik jendela kelas.' },
        { left: 'Hiperbola', right: 'Suaranya menggelegar membelah langit stadion.' },
        { left: 'Metafora', right: 'Perpustakaan adalah gudang ilmu bagi generasi muda.' }
      ],
      explanation: 'Personifikasi menginsankan benda mati (angin berbisik); hiperbola melebih-lebihkan (membelah langit); metafora membandingkan langsung tanpa kata pembanding (gudang ilmu).'
    },
    {
      id: 'q_akm_5',
      packageId: 'pkg_akm',
      type: 'ANALYTICAL',
      stimulus: 'STUDI KASUS KRISIS AIR BERSIH DESA MAKMUR: Sebuah desa berpenduduk 500 jiwa membutuhkan minimal 25.000 liter air bersih per hari. Saat musim kemarau, debit sumur bor hanya menghasilkan 16.000 liter/hari. Pemerintah desa menguji tiga sistem filtrasi air sungai: (1) Filter Pasir Lambat berkapasitas 10.000 L/hari dengan biaya operasional Rp300/L dan kekeruhan akhir 4 NTU; (2) Membran Ultrafiltrasi berkapasitas 12.000 L/hari dengan biaya Rp450/L dan kekeruhan akhir 0,8 NTU; (3) Sistem Hibrida Pasir + Karbon Aktif berkapasitas 9.500 L/hari dengan biaya Rp320/L dan kekeruhan akhir 1,5 NTU. Standar maksimal kekeruhan air minum aman adalah 2,0 NTU.',
      prompt: 'Berdasarkan analisis kapasitas, standar keamanan air minum, dan efisiensi biaya, sistem manakah yang paling layak dipilih untuk menutupi defisit air bersih desa tersebut?',
      options: [
        'Filter Pasir Lambat karena biaya operasionalnya paling murah',
        'Sistem Hibrida Pasir + Karbon Aktif karena memenuhi defisit 9.000 L/hari dengan kekeruhan < 2,0 NTU dan biaya lebih hemat',
        'Membran Ultrafiltrasi karena kapasitasnya paling besar tanpa mempertimbangkan anggaran',
        'Mengandalkan sumur bor saja dengan membatasi konsumsi warga hingga 50%',
        'Memilih Filter Pasir Lambat lalu mencampurnya dengan air sungai mentah'
      ],
      answer: 1,
      explanation: 'Defisit air = 25.000 - 16.000 = 9.000 L/hari. Filter Pasir Lambat gagal standar aman (4 NTU > 2,0 NTU). Sistem Hibrida mampu memasok 9.500 L/hari (> 9.000 L), aman (1,5 NTU < 2,0 NTU), dan jauh lebih hemat (Rp320/L vs Rp450/L).'
    },
    {
      id: 'q_sai_1',
      packageId: 'pkg_saintek',
      type: 'PG_SINGLE',
      stimulus: '',
      prompt: 'Sebuah bola bermassa 0,5 kg dilempar vertikal ke atas dengan kecepatan awal 20 m/s (g = 10 m/s²). Pada ketinggian berapakah energi kinetik bola tepat sama dengan energi potensialnya?',
      options: ['5 meter', '8 meter', '10 meter', '12 meter', '15 meter'],
      answer: 2,
      explanation: 'Energi mekanik awal EM = ½mv² = ½(0,5)(400) = 100 J. Saat EK = EP, maka EP = 50 J. EP = mgh → 50 = 0,5 × 10 × h → h = 10 meter.'
    },
    {
      id: 'q_sai_2',
      packageId: 'pkg_saintek',
      type: 'PG_COMPLEX',
      stimulus: '',
      prompt: 'Manakah pernyataan yang BENAR mengenai tahapan reaksi terang dan siklus Calvin pada fotosintesis tumbuhan C3?',
      options: [
        'Reaksi terang berlangsung di membran tilakoid kloroplas',
        'Fotolisis air pada reaksi terang menghasilkan gas O₂, proton H⁺, dan elektron',
        'Siklus Calvin memerlukan ATP dan NADPH yang dihasilkan oleh reaksi terang',
        'Fiksasi CO₂ pada siklus Calvin dikatalisis langsung oleh enzim ATP sintase',
        'Glukosa langsung terbentuk di dalam lumen tilakoid tanpa melibatkan stroma'
      ],
      answer: [0, 1, 2],
      explanation: 'Reaksi terang terjadi di tilakoid (A), memecah H₂O menjadi O₂ (B), dan menghasilkan ATP/NADPH untuk siklus Calvin di stroma (C). Enzim fiksasi CO₂ adalah RuBisCO, bukan ATP sintase.'
    },
    {
      id: 'q_sai_3',
      packageId: 'pkg_saintek',
      type: 'TRUE_FALSE',
      stimulus: 'Perhatikan reaksi kesetimbangan amonia (proses Haber-Bosch): N₂(g) + 3H₂(g) ⇌ 2NH₃(g), ΔH = -92 kJ/mol.',
      prompt: 'Evaluasi dampak perubahan kondisi sistem kesetimbangan di atas:',
      statements: [
        { text: 'Menaikkan tekanan sistem akan menggeser kesetimbangan ke arah pembentukan NH₃.', answer: true },
        { text: 'Menaikkan suhu sistem akan meningkatkan jumlah NH₃ yang dihasilkan.', answer: false },
        { text: 'Penambahan katalis besi mempercepat tercapainya kesetimbangan tanpa mengubah nilai Kc.', answer: true }
      ],
      explanation: 'Koefisien produk (2) < reaktan (4), sehingga kenaikan tekanan bergeser ke kanan (Benar). Reaksi eksoterm (ΔH < 0), kenaikan suhu bergeser ke kiri (Salah). Katalis tidak mengubah Kc (Benar).'
    },
    {
      id: 'q_sai_4',
      packageId: 'pkg_saintek',
      type: 'MATCHING',
      stimulus: '',
      prompt: "Jodohkan setiap fungsi f(x) di kolom kiri dengan turunan pertamanya f'(x) yang tepat di kolom kanan:",
      pairs: [
        { left: 'f(x) = 3x⁴ - 2x', right: "f'(x) = 12x³ - 2" },
        { left: 'f(x) = sin(2x)', right: "f'(x) = 2 cos(2x)" },
        { left: 'f(x) = e^(3x)', right: "f'(x) = 3e^(3x)" }
      ],
      explanation: 'Gunakan aturan pangkat untuk polinomial serta aturan rantai untuk fungsi trigonometri dan eksponensial natural.'
    },
    {
      id: 'q_sai_5',
      packageId: 'pkg_saintek',
      type: 'ANALYTICAL',
      stimulus: 'ANALISIS MIKROGRID PANEL SURYA SEKOLAH: Sebuah laboratorium sekolah membutuhkan pasokan energi listrik kontinu sebesar 12 kWh per hari. Panel surya yang terpasang memiliki kapasitas puncak 4 kWp dengan rata-rata penyinaran efektif 4 jam/hari dan efisiensi konversi inverter 85%. Kelebihan daya siang hari disimpan ke baterai Lithium-Ion berkapasitas 10 kWh dengan Depth of Discharge (DoD) maksimal 80% dan efisiensi siklus baterai 90%.',
      prompt: 'Berdasarkan perhitungan neraca energi sistem di atas, kesimpulan analitis manakah yang paling akurat?',
      options: [
        'Produksi energi harian panel surya bersih adalah 16 kWh sehingga surplus sangat besar',
        'Energi bersih setelah inverter adalah 13,6 kWh/hari, cukup memenuhi beban 12 kWh, namun cadangan malam dari baterai hanya efektif 7,2 kWh',
        'Baterai mampu menyuplai seluruh kebutuhan 12 kWh secara penuh tanpa listrik siang hari',
        'Sistem defisit energi karena panel 4 kWp hanya menghasilkan 4 kWh per hari',
        'Efisiensi inverter tidak memengaruhi total energi listrik AC yang tersedia'
      ],
      answer: 1,
      explanation: 'Produksi kotor = 4 kWp × 4 jam = 16 kWh. Setelah inverter (85%) = 13,6 kWh/hari (> 12 kWh beban harian). Kapasitas baterai efektif = 10 kWh × 80% (DoD) × 90% (efisiensi) = 7,2 kWh.'
    },
    {
      id: 'q_sos_1',
      packageId: 'pkg_soshum',
      type: 'PG_SINGLE',
      stimulus: '',
      prompt: 'Ketika tingkat inflasi melonjak tajam akibat kelebihan jumlah uang beredar di masyarakat, kebijakan moneter kontraktif yang paling tepat ditempuh oleh Bank Sentral adalah...',
      options: [
        'Menurunkan suku bunga acuan agar kredit konsumtif meningkat',
        'Membeli surat berharga negara di pasar terbuka secara masif',
        'Menurunkan rasio cadangan wajib minimum perbankan',
        'Menaikkan suku bunga acuan dan menjual Sertifikat Bank Indonesia (SBI)',
        'Menghapus pajak penghasilan seluruh sektor industri'
      ],
      answer: 3,
      explanation: 'Kebijakan moneter kontraktif (tight money policy) dilakukan dengan menaikkan suku bunga acuan dan menjual surat berharga (operasi pasar terbuka) untuk menyerap uang beredar.'
    },
    {
      id: 'q_sos_2',
      packageId: 'pkg_soshum',
      type: 'PG_COMPLEX',
      stimulus: '',
      prompt: 'Dalam kajian sosiologi tentang stratifikasi terbuka, pilih SEMUA faktor struktural dan kultural yang secara nyata mendorong terjadinya mobilitas sosial vertikal ke atas:',
      options: [
        'Akses pendidikan tinggi dan sertifikasi keahlian yang merata',
        'Sistem kasta tertutup yang menentukan profesi sejak lahir',
        'Pertumbuhan ekonomi digital yang membuka lapangan kerja profesional baru',
        'Etos kerja tinggi disertai jejaring sosial produktif',
        'Isolasi geografis tanpa infrastruktur transportasi dan internet'
      ],
      answer: [0, 2, 3],
      explanation: 'Pendidikan (A), ekspansi struktur pekerjaan baru (C), serta motivasi dan modal sosial (D) mendorong mobilitas naik. Sistem kasta (B) dan isolasi (E) merupakan penghambat.'
    },
    {
      id: 'q_sos_3',
      packageId: 'pkg_soshum',
      type: 'TRUE_FALSE',
      stimulus: 'Fenomena interaksi laut-atmosfer di Samudra Pasifik Ekuatorial (ENSO) berdampak signifikan terhadap iklim musiman di kepulauan Indonesia.',
      prompt: 'Tentukan kebenaran setiap pernyataan geografis mengenai El Niño dan La Niña berikut:',
      statements: [
        { text: 'Saat El Niño kuat terjadi, sebagian besar wilayah Indonesia mengalami penurunan curah hujan dan risiko kekeringan.', answer: true },
        { text: 'La Niña ditandai oleh mendinginnya suhu permukaan laut di Pasifik tengah-timur sehingga meningkatkan curah hujan di Indonesia.', answer: true },
        { text: 'El Niño selalu menyebabkan banjir bandang merata di seluruh Jawa dan Nusa Tenggara pada musim kemarau.', answer: false }
      ],
      explanation: 'El Niño memicu kemarau panjang/kekeringan di Indonesia (Benar), sedangkan La Niña memperkuat pembentukan awan hujan (Benar). Pernyataan ketiga terbalik (Salah).'
    },
    {
      id: 'q_sos_4',
      packageId: 'pkg_soshum',
      type: 'MATCHING',
      stimulus: '',
      prompt: 'Pasangkan peristiwa penting dalam sejarah Indonesia dengan fakta tokoh/tahun yang bersesuaian:',
      pairs: [
        { left: 'Sumpah Pemuda', right: '28 Oktober 1928 — Ikrar Satu Nusa, Satu Bangsa, Satu Bahasa' },
        { left: 'Konferensi Asia Afrika Bandung', right: '1955 — Dasa Sila Bandung & Solidaritas Bangsa Merdeka' },
        { left: 'Dekrit Presiden', right: '5 Juli 1959 — Kembali berlakunya UUD 1945' }
      ],
      explanation: 'Sumpah Pemuda terjadi 28 Oktober 1928, KAA Bandung berlangsung April 1955, dan Dekrit Presiden diumumkan 5 Juli 1959.'
    },
    {
      id: 'q_sos_5',
      packageId: 'pkg_soshum',
      type: 'ANALYTICAL',
      stimulus: 'STUDI KASUS URBANISASI & KOTA SATELIT: Dalam 10 tahun terakhir, penduduk kota penyangga (kota satelit) meningkat 42% karena harga lahan di kota inti tidak terjangkau. Namun, 70% lapangan kerja formal tetap terpusat di kota inti, sementara jaringan transportasi massal berbasis rel baru melayani 18% komuter. Akibatnya, kemacetan harian mencapai 3,5 jam pulang-pergi dan produktivitas tenaga kerja menurun.',
      prompt: 'Kebijakan tata ruang dan ekonomi regional jangka menengah manakah yang paling efektif mengatasi akar persoalan pada studi kasus tersebut?',
      options: [
        'Melarang penduduk kota satelit bekerja di kota inti melalui peraturan daerah',
        'Mengintegrasikan sistem angkutan massal cepat (TOD) sekaligus mengembangkan pusat pertumbuhan ekonomi terdesentralisasi di kota satelit',
        'Menghapus seluruh ruang terbuka hijau di kota inti untuk membangun jalan tol bertingkat saja',
        'Menaikkan tarif parkir di kota satelit agar warga tetap menggunakan kendaraan pribadi',
        'Menghentikan pembangunan perumahan di seluruh wilayah aglomerasi'
      ],
      answer: 1,
      explanation: 'Masalah bersumber dari ketimpangan lokasi kerja vs hunian serta minimnya transit massal. Solusi sistemik adalah Transit-Oriented Development (TOD) dan desentralisasi pusat ekonomi ke kota satelit.'
    },
    {
      id: 'q_rem_1',
      packageId: 'pkg_remedial',
      type: 'PG_SINGLE',
      stimulus: '',
      prompt: 'Sebuah kereta api melaju dengan kecepatan konstan 75 km/jam. Berapa waktu yang dibutuhkan kereta untuk menempuh jarak 225 km?',
      options: ['2 jam', '2,5 jam', '3 jam', '3,5 jam', '4 jam'],
      answer: 2,
      explanation: 'Waktu = Jarak / Kecepatan = 225 km / 75 km/jam = 3 jam.'
    },
    {
      id: 'q_rem_2',
      packageId: 'pkg_remedial',
      type: 'PG_COMPLEX',
      stimulus: '',
      prompt: 'Pilih SEMUA ciri yang tepat dari sebuah paragraf deduktif yang baik:',
      options: [
        'Kalimat utama berisi gagasan pokok berada di awal paragraf',
        'Kalimat-kalimat berikutnya berfungsi sebagai penjelas dan bukti pendukung',
        'Gagasan utama baru disimpulkan pada kalimat paling akhir saja',
        'Memiliki kepaduan (kohesi) dan kesatuan makna (koherensi) antarkalimat',
        'Setiap kalimat membahas topik yang sama sekali berbeda'
      ],
      answer: [0, 1, 3],
      explanation: 'Paragraf deduktif meletakkan ide pokok di awal (A), diikuti kalimat penjelas (B), serta tetap padu dan koheren (D).'
    },
    {
      id: 'q_rem_3',
      packageId: 'pkg_remedial',
      type: 'TRUE_FALSE',
      stimulus: 'Sebuah kotak berisi 4 bola merah, 3 bola biru, dan 3 bola kuning (total 10 bola identik ukurannya). Diambil 1 bola secara acak.',
      prompt: 'Tentukan apakah pernyataan peluang berikut Benar atau Salah:',
      statements: [
        { text: 'Peluang terambilnya bola berwarna merah adalah 0,4 atau 40%.', answer: true },
        { text: 'Peluang terambilnya bola bukan kuning adalah 0,3.', answer: false },
        { text: 'Peluang terambilnya bola biru sama besar dengan peluang bola kuning.', answer: true }
      ],
      explanation: 'Merah = 4/10 = 0,4 (Benar). Bukan kuning = (4+3)/10 = 0,7 (Salah). Biru = 3/10 dan kuning = 3/10 (Benar).'
    },
    {
      id: 'q_rem_4',
      packageId: 'pkg_remedial',
      type: 'MATCHING',
      stimulus: '',
      prompt: 'Pasangkan besaran fisika dasar di kolom kiri dengan Satuan Internasional (SI) di kolom kanan:',
      pairs: [
        { left: 'Gaya (Force)', right: 'Newton (N)' },
        { left: 'Energi / Usaha', right: 'Joule (J)' },
        { left: 'Daya Listrik', right: 'Watt (W)' }
      ],
      explanation: 'Dalam Sistem Internasional (SI), gaya diukur dalam Newton, energi/usaha dalam Joule, dan daya dalam Watt.'
    },
    {
      id: 'q_rem_5',
      packageId: 'pkg_remedial',
      type: 'ANALYTICAL',
      stimulus: 'STUDI KASUS LITERASI FINANSIAL PELAJAR: Rina menerima uang saku bulanan sebesar Rp600.000. Ia menerapkan prinsip anggaran 50-30-20 (50% kebutuhan pokok sekolah, 30% keinginan/hiburan, 20% tabungan). Bulan ini, Rina ingin membeli kamus ilmiah seharga Rp180.000 pada akhir bulan tanpa mengganggu alokasi kebutuhan pokoknya.',
      prompt: 'Strategi pengelolaan keuangan manakah yang paling rasional bagi Rina untuk membeli kamus tersebut tepat waktu?',
      options: [
        'Menggunakan jatah tabungan 20% (Rp120.000) ditambah penghematan Rp60.000 dari pos keinginan/hiburan',
        'Mengambil seluruh pos kebutuhan pokok sekolah selama 2 minggu',
        'Berutang kepada teman dan tidak menyisihkan tabungan sama sekali selama 3 bulan',
        'Membeli barang hiburan terlebih dahulu hingga seluruh pos keinginan habis',
        'Menunda makan siang di sekolah agar uang saku pokok utuh'
      ],
      answer: 0,
      explanation: 'Pos tabungan 20% = Rp120.000 dan pos keinginan 30% = Rp180.000. Menggabungkan Rp120.000 + Rp60.000 dari penghematan pos keinginan mencukupi Rp180.000 tanpa mengorbankan kebutuhan pokok.'
    }
  ];
}
