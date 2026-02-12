
import { GoogleGenerativeAI } from "@google/generative-ai";
import * as fs from 'fs';
import * as path from 'path';
import { PDFDocument } from 'pdf-lib';
import { getDb, runQuery, getQuery, allQuery } from './db';
import * as dotenv from 'dotenv';
import { INLINE_QA_PROMPT } from './prompts';

dotenv.config();

// Configuration
const API_KEY = process.env.GEMINI_API_KEY || 'AIzaSyBpVlvdPf8khmnsllOTsklnM7jowzYdXjI';
const INPUT_DIR = "e:/Books/output/question bank/extraciton task grade 9";

const genAI = new GoogleGenerativeAI(API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-2.5-pro" });

// Existing Prompts (Keep as fallbacks or for Separate Page mode)
const QUESTIONS_PROMPT = (subject: string, year: string, modelInfo: string) => `
You are extracting questions from an exam paper.
Context: ${subject} exam, ${year}${modelInfo}.

Extract ALL questions from this document section.

Return a JSON object:
{
  "sections": [
    {
      "section_name": "Part name (e.g., Multiple Choice, السؤال الأول)",
      "sub_subject": "Topic of this section (e.g., Integration, Grammar) or null",
      "instruction_text": "Any instructions for this section",
      "questions": [
        {
          "question_number": "1",
          "question_text": "The complete question text",
          "options": ["A) ...", "B) ...", "C) ...", "D) ..."],
          "question_type": "mcq"
        }
      ]
    }
  ]
}

CRITICAL RULES:
1. Extract EVERY question - do not skip any
2. **MATH/PHYSICS FORMULAS**: You MUST use LaTeX format.
   - Inline math: $...$ 
3. Preserve Arabic text exactly as written (right-to-left).
4. For non-MCQ questions, leave options as empty array.
`;

const ANSWERS_PROMPT = (subject: string, year: string, modelInfo: string) => `
Extract answer keys from this exam answer sheet.
Context: ${subject} exam, ${year}${modelInfo}.

Return a JSON object:
{
  "answers": [
    {
      "question_number": "1",
      "answer": "The correct answer",
      "explanation": "Any explanation (or null)"
    }
  ]
}
`;

async function cleanJson(text: string): Promise<any> {
    const cleaned = text.replace(/```json/g, "").replace(/```/g, "").trim();
    try {
        return JSON.parse(cleaned);
    } catch {
        const start = cleaned.indexOf("{");
        const end = cleaned.lastIndexOf("}") + 1;
        if (start >= 0 && end > start) {
            try { return JSON.parse(cleaned.substring(start, end)); } catch { }
        }
    }
    return null;
}

async function createChunk(pdfPath: string, startPage: number, endPage: number): Promise<string | null> {
    try {
        const pdfBytes = fs.readFileSync(pdfPath);
        const pdfDoc = await PDFDocument.load(pdfBytes);
        const newDoc = await PDFDocument.create();

        // Ensure valid range
        const totalPages = pdfDoc.getPageCount();
        const start = Math.max(0, startPage - 1); // 1-indexed to 0-indexed
        const end = Math.min(totalPages, endPage); // inclusive/exclusive handling

        if (start >= end) return null;

        const indices = pdfDoc.getPageIndices().slice(start, end);
        if (indices.length === 0) return null;

        const pages = await newDoc.copyPages(pdfDoc, indices);
        pages.forEach(page => newDoc.addPage(page));

        const chunksDir = path.join(path.dirname(pdfPath), "temp_chunks");
        if (!fs.existsSync(chunksDir)) fs.mkdirSync(chunksDir, { recursive: true });

        const outPath = path.join(chunksDir, `chunk_${path.basename(pdfPath, '.pdf')}_${startPage}-${endPage}.pdf`);
        fs.writeFileSync(outPath, await newDoc.save());
        return outPath;
    } catch (e) {
        console.error("Chunk Error:", e);
        return null;
    }
}

async function fileToGenerativePart(path: string, mimeType: string) {
    return {
        inlineData: {
            data: Buffer.from(fs.readFileSync(path)).toString("base64"),
            mimeType
        },
    };
}

async function saveQuestions(db: any, questionsData: any, answersData: any, examId: number, modelId: number | null, isInline = false) {
    if (!questionsData) return 0;

    // Normalize structure: Inline mode returns { questions: [] }, Separate mode returns { sections: [] }
    let sections = [];
    if (isInline) {
        // Wrap inline questions in a default section
        sections = [{
            section_name: "Default Section",
            sub_subject: null,
            instruction_text: null,
            questions: questionsData.questions || []
        }];
    } else {
        sections = questionsData.sections || [];
    }

    let savedCount = 0;
    const answerLookup: any = {};

    if (answersData) {
        const list = Array.isArray(answersData) ? answersData : (answersData.answers || []);
        for (const a of list) {
            answerLookup[String(a.question_number).trim()] = a;
        }
    }

    for (const section of sections) {
        await runQuery(db, `
            INSERT INTO sections (exam_id, model_id, section_name, sub_subject, instruction_text)
            VALUES (?, ?, ?, ?, ?)
        `, [examId, modelId, section.section_name, section.sub_subject, section.instruction_text]);

        const sectionRow = await getQuery(db, "SELECT last_insert_rowid() as id");
        const sectionId = sectionRow.id;

        for (const q of (section.questions || [])) {
            const qNum = String(q.question_number).trim();

            let solution = null;
            let explanation = null;

            if (isInline) {
                solution = q.solution;
                explanation = q.explanation;
            } else {
                const ans = answerLookup[qNum] || {};
                solution = ans.answer;
                explanation = ans.explanation;
            }

            await runQuery(db, `
                INSERT INTO questions (
                    section_id, question_number, question_text, 
                    options, solution, explanation, question_type, raw_json
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                sectionId,
                qNum,
                q.question_text,
                JSON.stringify(q.options || []),
                solution,
                explanation,
                q.question_type || 'mcq',
                JSON.stringify(q)
            ]);
            savedCount++;
        }
    }
    return savedCount;
}

const JSON_BACKUP_DIR = "e:/Books/output/question bank/ts_extraction/json_backup";

async function backupQuestions(filename: string, taskName: string, questions: any, answers: any) {
    try {
        if (!fs.existsSync(JSON_BACKUP_DIR)) fs.mkdirSync(JSON_BACKUP_DIR, { recursive: true });
        const safeName = filename.replace(/[^a-z0-9]/gi, '_').toLowerCase();
        const safeTask = taskName.replace(/[^a-z0-9]/gi, '_').toLowerCase();
        const outPath = path.join(JSON_BACKUP_DIR, `backup_${safeName}_${safeTask}.json`);
        fs.writeFileSync(outPath, JSON.stringify({ questions, answers, timestamp: new Date().toISOString() }, null, 2));
    } catch (e) {
        console.error("Backup Error:", e);
    }
}

async function processSource(sourceId: number) {
    const db = getDb();

    // Get source info
    const source = await getQuery(db, "SELECT * FROM sources WHERE id = ?", [sourceId]);
    if (!source) { db.close(); return; }

    console.log(`\nProcessing Content: ${source.filename}`);

    const findFile = (dir: string, targetName: string): string | null => {
        if (!fs.existsSync(dir)) return null;
        const list = fs.readdirSync(dir);
        for (const file of list) {
            if (file === 'temp_chunks' || file.startsWith('temp_')) continue;
            const p = path.join(dir, file);
            if (fs.statSync(p).isDirectory()) {
                const f = findFile(p, targetName);
                if (f) return f;
            } else if (file === targetName) {
                return p;
            }
        }
        return null;
    };

    const fullPath = findFile(INPUT_DIR, source.filename);
    if (!fullPath) {
        console.error(`PDF not found in recursive search: ${source.filename}`);
        db.close();
        return;
    }

    const exams = await allQuery(db, "SELECT * FROM exams WHERE source_id = ? AND extracted = 0", [sourceId]);

    for (const exam of exams) {
        console.log(`  Exam: ${exam.academic_year} (${exam.subject}) - ID: ${exam.id} [${exam.answer_mode}]`);

        // Get Topics if available
        const topics = await allQuery(db, "SELECT * FROM exam_topics WHERE exam_id = ? ORDER BY question_start", [exam.id]);

        let tasks = [];

        // --- INLINE MODE ---
        if (exam.answer_mode === 'inline') {
            if (topics.length > 0) {
                // Create tasks by topic
                // Heuristic: Map question ranges to pages? No, we only have page range for the whole exam.
                // Ideally we'd know which page each topic starts on, but we don't.
                // So we process the whole exam range in chunks if it's large, or whole if small.
                // For now, let's process the whole exam range, but pass the topic list to the prompt context!
                tasks.push({
                    type: 'exam_inline',
                    name: 'Full Exam (Inline)',
                    qRange: [exam.questions_page_start, exam.questions_page_end],
                    topics: topics
                });
            } else {
                tasks.push({
                    type: 'exam_inline',
                    name: 'Full Exam (Inline)',
                    qRange: [exam.questions_page_start, exam.questions_page_end],
                    topics: []
                });
            }

            // --- SEPARATE PAGE / MODEL MODE ---
        } else {
            if (exam.has_models) {
                const models = await allQuery(db, "SELECT * FROM models WHERE exam_id = ? AND extracted = 0", [exam.id]);
                for (const m of models) {
                    tasks.push({
                        id: m.id,
                        type: 'model',
                        name: m.model_name,
                        qRange: [m.questions_page_start, m.questions_page_end],
                        aRange: [m.answers_page_start, m.answers_page_end]
                    });
                }
            } else {
                tasks.push({
                    id: exam.id,
                    type: 'exam',
                    name: 'Main',
                    qRange: [exam.questions_page_start, exam.questions_page_end],
                    aRange: [exam.answers_page_start, exam.answers_page_end]
                });
            }
        }

        for (const task of tasks) {
            console.log(`    Task [${task.type}]: ${task.name}`);

            // --- INLINE PROCESS ---
            if (task.type === 'exam_inline') {
                const [start, end] = task.qRange;
                if (!start || !end) { console.log("      Skipping: Missing page range"); continue; }

                console.log(`      Inline Extraction: ${start}-${end}`);

                // Chunking Strategy: If > 10 pages, split? For now, process as one.
                const chunkPath = await createChunk(fullPath, start, end);

                if (chunkPath) {
                    try {
                        const part = await fileToGenerativePart(chunkPath, "application/pdf");

                        // Construct Topic Context string
                        let topicContext = null;
                        if (task.topics && task.topics.length > 0) {
                            topicContext = task.topics.map((t: any) => `${t.topic_label}: Q${t.question_start}-${t.question_end}`).join(", ");
                        }

                        const prompt = INLINE_QA_PROMPT(exam.subject, exam.academic_year, topicContext);

                        const result = await model.generateContent([prompt, part]);
                        const data = await cleanJson(result.response.text());

                        console.log(`        Found ${data?.questions?.length || 0} questions.`);

                        await backupQuestions(source.filename, task.name, data, null);
                        const count = await saveQuestions(db, data, null, exam.id, null, true);
                        console.log(`      Saved ${count} questions.`);

                        await runQuery(db, "UPDATE exams SET extracted = 1 WHERE id = ?", [exam.id]);

                    } catch (e) {
                        console.error("        Error:", e);
                    } finally {
                        if (fs.existsSync(chunkPath)) fs.unlinkSync(chunkPath);
                    }
                }

                // --- SEPARATE PAGE PROCESS ---
            } else {
                const [qStart, qEnd] = task.qRange;
                const aRange = (task as any).aRange;
                const [aStart, aEnd] = aRange || [null, null];

                let questionsData = null;
                // Question Extraction
                if (qStart && qEnd) {
                    console.log(`      Questions: ${qStart}-${qEnd}`);
                    const chunkPath = await createChunk(fullPath, qStart, qEnd);
                    if (chunkPath) {
                        try {
                            const part = await fileToGenerativePart(chunkPath, "application/pdf");
                            const modelInfo = task.type === 'model' ? `, Model: ${task.name}` : "";
                            const prompt = QUESTIONS_PROMPT(exam.subject, exam.academic_year, modelInfo);
                            const result = await model.generateContent([prompt, part]);
                            questionsData = await cleanJson(result.response.text());
                            console.log(`        Sections: ${questionsData?.sections?.length || 0}`);
                        } catch (e) { console.error("        Error:", e); }
                        finally { if (fs.existsSync(chunkPath)) fs.unlinkSync(chunkPath); }
                    }
                }

                let answersData = null;
                // Answer Extraction
                if (aStart && aEnd) {
                    console.log(`      Answers: ${aStart}-${aEnd}`);
                    const chunkPathA = await createChunk(fullPath, aStart, aEnd);
                    if (chunkPathA) {
                        try {
                            const part = await fileToGenerativePart(chunkPathA, "application/pdf");
                            const modelInfo = task.type === 'model' ? `, Model: ${task.name}` : "";
                            const prompt = ANSWERS_PROMPT(exam.subject, exam.academic_year, modelInfo);
                            const result = await model.generateContent([prompt, part]);
                            answersData = await cleanJson(result.response.text());
                            console.log(`        Answers found: ${answersData?.answers?.length || 0}`);
                        } catch (e) { console.error("        Error:", e); }
                        finally { if (fs.existsSync(chunkPathA)) fs.unlinkSync(chunkPathA); }
                    }
                }

                await backupQuestions(source.filename, task.name, questionsData, answersData);

                const examId = exam.id; // Correct scope? Yes, 'exam' is outer loop
                const modelId = task.type === 'model' ? task.id : null;
                const count = await saveQuestions(db, questionsData, answersData, examId, modelId, false);
                console.log(`      Saved ${count} questions.`);

                if (task.type === 'model') {
                    await runQuery(db, "UPDATE models SET extracted = 1 WHERE id = ?", [task.id]);
                } else {
                    await runQuery(db, "UPDATE exams SET extracted = 1 WHERE id = ?", [task.id]);
                }
            }
        }

        // If all models extracted, mark exam as extracted
        if (exam.has_models) {
            const pending = await getQuery(db, "SELECT count(*) as count FROM models WHERE exam_id = ? AND extracted = 0", [exam.id]);
            if (pending.count === 0) {
                await runQuery(db, "UPDATE exams SET extracted = 1 WHERE id = ?", [exam.id]);
            }
        }
    }

    await runQuery(db, "UPDATE sources SET processed_step2 = 1 WHERE id = ?", [sourceId]);
    db.close();
}

async function main() {
    const db = getDb();
    const sources = await allQuery(db, "SELECT id FROM sources WHERE processed_step1 = 1 AND processed_step2 = 0");
    db.close();

    console.log(`Found ${sources.length} sources ready for Step 2.`);

    for (const source of sources) {
        await processSource(source.id);
    }
}

if (require.main === module) {
    main();
}

export { processSource };
