CREATE TABLE sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT UNIQUE,
    total_pages INTEGER,
    processed_step1 BOOLEAN DEFAULT 0,
    processed_step2 BOOLEAN DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
, grade INTEGER, language TEXT DEFAULT 'ar', is_ar BOOLEAN DEFAULT 1, ocr BOOLEAN DEFAULT 0, note TEXT, to_process BOOLEAN DEFAULT 1, questions_count INTEGER DEFAULT 0, models_count INTEGER DEFAULT 0, exams_count INTEGER DEFAULT 0);
--------------------------------------------------
CREATE TABLE sqlite_sequence(name,seq);
--------------------------------------------------
CREATE TABLE exams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id INTEGER,
    subject TEXT,
    sub_subject TEXT,            -- e.g., "General Physics", "Thermodynamics"
    academic_year TEXT,
    session TEXT,
    has_models BOOLEAN DEFAULT 0,
    questions_page_start INTEGER,
    questions_page_end INTEGER,
    answers_page_start INTEGER,
    answers_page_end INTEGER,
    extracted BOOLEAN DEFAULT 0,
    FOREIGN KEY(source_id) REFERENCES sources(id)
);
--------------------------------------------------
CREATE TABLE models (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exam_id INTEGER,
    model_name TEXT,
    sub_subject TEXT,            -- Specific branch if applicable (e.g. "Calculus" model)
    questions_page_start INTEGER,
    questions_page_end INTEGER,
    answers_page_start INTEGER,
    answers_page_end INTEGER,
    extracted BOOLEAN DEFAULT 0,
    FOREIGN KEY(exam_id) REFERENCES exams(id)
);
--------------------------------------------------
CREATE TABLE sections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exam_id INTEGER,
    model_id INTEGER,
    section_name TEXT,
    sub_subject TEXT,            -- Topic of the section (e.g. "Organic Chemistry")
    instruction_text TEXT,
    FOREIGN KEY(exam_id) REFERENCES exams(id),
    FOREIGN KEY(model_id) REFERENCES models(id)
);
--------------------------------------------------
CREATE TABLE questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    section_id INTEGER,
    question_number TEXT,
    question_text TEXT,
    options TEXT,
    solution TEXT,
    explanation TEXT,
    question_type TEXT DEFAULT 'mcq',
    page_number INTEGER,
    raw_json TEXT,
    FOREIGN KEY(section_id) REFERENCES sections(id)
);
--------------------------------------------------
