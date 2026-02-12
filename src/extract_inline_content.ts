
import { GoogleGenerativeAI } from "@google/generative-ai";
import * as fs from 'fs';
import * as path from 'path';
import { PDFDocument } from 'pdf-lib';
import { getDb, runQuery, getQuery, allQuery } from './db';
import * as dotenv from 'dotenv';
import { INLINE_QA_PROMPT, SEPARATE_ANSWER_KEY_PROMPT } from './prompts';

dotenv.config();

// Configuration
const API_KEY = process.env.GEMINI_API_KEY || 'AIzaSyBpVlvdPf8khmnsllOTsklnM7jowzYdXjI';
const INPUT_DIR = process.env.PDF_SOURCE_DIR || "e:/Books/output/question bank/extraciton task grade 9";

const genAI = new GoogleGenerativeAI(API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

// Simple Concurrency Helper
async function runConcurrent<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
    const executing: Promise<void>[] = [];
    for (const item of items) {
        const p = fn(item).then(() => {
            executing.splice(executing.indexOf(p), 1);
        });
        executing.push(p);
        if (executing.length >= limit) {
            await Promise.race(executing);
        }
    }
    await Promise.all(executing);
}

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

        const totalPages = pdfDoc.getPageCount();
        const start = Math.max(0, startPage - 1); // 1-indexed to 0-indexed
        const end = Math.min(totalPages, endPage);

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

async function saveQuestions(db: any, sectionsData: any, examId: number, topics: any[]) {
    if (!sectionsData || !sectionsData.sections) return 0;

    let savedCount = 0;

    for (const section of sectionsData.sections) {
        // Find matching topic to get the sub_subject
        let subSubject = section.sub_subject || section.section_name;

        // Optionally try to fuzzy match with detected topics
        const matchedTopic = topics.find(t =>
            t.topic_label.toLowerCase().includes(String(subSubject).toLowerCase()) ||
            String(subSubject).toLowerCase().includes(t.topic_label.toLowerCase())
        );

        if (matchedTopic) {
            subSubject = matchedTopic.topic_label;
        }

        await runQuery(db, `
            INSERT INTO sections (exam_id, model_id, section_name, sub_subject, instruction_text)
            VALUES (?, NULL, ?, ?, ?)
        `, [examId, section.section_name, subSubject, section.instruction_text]);

        const sectionRow = await getQuery(db, "SELECT last_insert_rowid() as id");
        const sectionId = sectionRow.id;

        for (const q of section.questions || []) {
            const qNum = String(q.question_number).trim();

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
                q.solution || null,
                q.explanation || null,
                q.question_type || 'mcq',
                JSON.stringify(q)
            ]);
            savedCount++;
        }
    }
    return savedCount;
}

const JSON_BACKUP_DIR = "e:/Books/output/question bank/ts_extraction/json_backup";

async function backupQuestions(filename: string, taskName: string, data: any) {
    try {
        if (!fs.existsSync(JSON_BACKUP_DIR)) fs.mkdirSync(JSON_BACKUP_DIR, { recursive: true });
        const safeName = filename.replace(/[^a-z0-9]/gi, '_').toLowerCase();
        const safeTask = taskName.replace(/[^a-z0-9]/gi, '_').toLowerCase();
        const outPath = path.join(JSON_BACKUP_DIR, `backup_${safeName}_${safeTask}.json`);
        fs.writeFileSync(outPath, JSON.stringify({ ...data, timestamp: new Date().toISOString() }, null, 2));
    } catch (e) {
        console.error("Backup Error:", e);
    }
}

// Function to process sources SPECIFICALLY for Inline/No-Model exams
export async function processSourceNoModels(sourceId: number) {
    const db = getDb();

    const source = await getQuery(db, "SELECT * FROM sources WHERE id = ?", [sourceId]);
    if (!source) { db.close(); return; }

    console.log(`\nProcessing No-Model Content: ${source.filename}`);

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
        console.error(`PDF not found: ${source.filename}`);
        db.close();
        return;
    }

    const exams = await allQuery(db, `
        SELECT * FROM exams 
        WHERE source_id = ? 
        AND extracted = 0
        -- Process any exam that hasn't been extracted, regardless of model status, 
        -- as long as we have a valid structure (processed_step1=1 from source check)
        -- We trust the prompt logic to handle inline/separate modes.
    `, [sourceId]);

    for (const exam of exams) {
        console.log(`  Exam: ${exam.academic_year} (${exam.subject}) - ID: ${exam.id} [${exam.answer_mode}]`);

        const topics = await allQuery(db, "SELECT * FROM exam_topics WHERE exam_id = ? AND extracted = 0 ORDER BY questions_page_start", [exam.id]);

        const [totalStart, totalEnd] = [exam.questions_page_start, exam.questions_page_end];
        if (!totalStart || !totalEnd) continue;

        let totalExamSaved = 0;

        if (topics.length > 0 && topics.every((t: any) => t.questions_page_start && t.questions_page_end)) {
            console.log(`      Found ${topics.length} topics with page ranges. Extracting in parallel...`);

            // Verify limit
            const CONCURRENCY = Number(process.env.CONCURRENCY_LIMIT) || 10;

            await runConcurrent(topics, CONCURRENCY, async (topic: any) => {
                console.log(`      Starting Topic: ${topic.topic_label} (Pages ${topic.questions_page_start}-${topic.questions_page_end})`);

                const chunkPath = await createChunk(fullPath, topic.questions_page_start, topic.questions_page_end);
                let answerChunkPath: string | null = null;

                // Check if answer pages are defined and distinct
                if (topic.answers_page_start && topic.answers_page_end) {
                    // console.log(`      Answer Pages: ${topic.answers_page_start}-${topic.answers_page_end}`);
                    answerChunkPath = await createChunk(fullPath, topic.answers_page_start, topic.answers_page_end);
                }

                if (chunkPath) {
                    try {
                        const parts = [await fileToGenerativePart(chunkPath, "application/pdf")];
                        const promptContext = `Topic: ${topic.topic_label}`;

                        let prompt;
                        if (answerChunkPath) {
                            parts.push(await fileToGenerativePart(answerChunkPath, "application/pdf"));
                            prompt = SEPARATE_ANSWER_KEY_PROMPT(exam.subject, exam.academic_year, promptContext);
                        } else {
                            prompt = INLINE_QA_PROMPT(exam.subject, exam.academic_year, promptContext);
                        }

                        const result = await model.generateContent([prompt, ...parts]);
                        const data = await cleanJson(result.response.text());

                        if (data && data.sections) {
                            const count = await saveQuestions(db, data, exam.id, topics);
                            totalExamSaved += count;
                            console.log(`        Extracted ${count} questions for topic: ${topic.topic_label}.`);
                            await runQuery(db, "UPDATE exam_topics SET extracted = 1 WHERE id = ?", [topic.id]);
                            await backupQuestions(source.filename, `Exam_${exam.id}_Topic_${topic.topic_label}`, data);
                        }
                    } catch (e) {
                        console.error(`        Error on topic ${topic.topic_label}:`, e);
                    } finally {
                        if (fs.existsSync(chunkPath)) fs.unlinkSync(chunkPath);
                        if (answerChunkPath && fs.existsSync(answerChunkPath)) fs.unlinkSync(answerChunkPath);
                    }
                }
            });
        } else {
            console.log(`      No specific topic page ranges found. Falling back to fixed chunking (Pages ${totalStart}-${totalEnd})...`);
            // Construct general topic context if some topics exist but no ranges
            const topicContext = topics.length > 0
                ? topics.map((t: any) => `${t.topic_label}: Q${t.question_start}-${t.question_end}`).join(", ")
                : null;

            const CHUNK_SIZE = 10;
            for (let start = totalStart; start <= totalEnd; start += CHUNK_SIZE) {
                const end = Math.min(start + CHUNK_SIZE - 1, totalEnd);
                console.log(`      Chunk: Pages ${start}-${end}`);

                const chunkPath = await createChunk(fullPath, start, end);
                if (chunkPath) {
                    try {
                        const part = await fileToGenerativePart(chunkPath, "application/pdf");
                        const prompt = INLINE_QA_PROMPT(exam.subject, exam.academic_year, topicContext);

                        const result = await model.generateContent([prompt, part]);
                        const data = await cleanJson(result.response.text());

                        if (data && data.sections) {
                            const count = await saveQuestions(db, data, exam.id, topics);
                            totalExamSaved += count;
                            console.log(`        Extracted ${count} questions from this chunk.`);
                            await backupQuestions(source.filename, `Exam_${exam.id}_p${start}_${end}`, data);
                        }
                    } catch (e) {
                        console.error(`        Error on chunk ${start}-${end}:`, e);
                    } finally {
                        if (fs.existsSync(chunkPath)) fs.unlinkSync(chunkPath);
                    }
                }
            }
        }

        if (totalExamSaved > 0) {
            await runQuery(db, "UPDATE exams SET extracted = 1 WHERE id = ?", [exam.id]);
            console.log(`      Final: Saved ${totalExamSaved} questions for Exam ${exam.id}`);
        }
    }

    const pending = await getQuery(db, "SELECT count(*) as count FROM exams WHERE source_id = ? AND extracted = 0 AND has_models = 0", [sourceId]);
    if (pending.count === 0) {
        await runQuery(db, "UPDATE sources SET processed_step2 = 1 WHERE id = ?", [sourceId]);
    }

    db.close();
}
