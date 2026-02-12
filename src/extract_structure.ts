
import { GoogleGenerativeAI } from "@google/generative-ai";
import * as fs from 'fs';
import * as path from 'path';
import { PDFDocument } from 'pdf-lib';
import { getDb, runQuery, getQuery } from './db';
import * as dotenv from 'dotenv';
import { METADATA_PROMPT, PAGE_DETECT_PROMPT } from './prompts';
dotenv.config();

// Configuration
const API_KEY = process.env.GEMINI_API_KEY || 'AIzaSyBpVlvdPf8khmnsllOTsklnM7jowzYdXjI';
const INPUT_DIR = process.env.PDF_SOURCE_DIR || "e:/Books/output/question bank/extraciton task grade 9";

const genAI = new GoogleGenerativeAI(API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

// Prompts moved to prompts.ts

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

        // 0-indexed indices for slice
        const indices = pdfDoc.getPageIndices().slice(startPage, endPage);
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

async function processFile(filePath: string) {
    const filename = path.basename(filePath);
    console.log(`\nProcessing: ${filename}`);

    const db = getDb();

    // 1. Get/Register Source
    let source = await getQuery(db, "SELECT * FROM sources WHERE filename = ?", [filename]);
    let sourceId: number;
    let totalPages = 0;

    if (source) {
        sourceId = source.id;
        totalPages = source.total_pages;
    } else {
        try {
            const pdfBytes = fs.readFileSync(filePath);
            const pdfDoc = await PDFDocument.load(pdfBytes);
            totalPages = pdfDoc.getPageCount();
        } catch { totalPages = 0; }

        await runQuery(db, "INSERT INTO sources (filename, total_pages, to_process, grade) VALUES (?, ?, 1, 9)", [filename, totalPages]);
        source = await getQuery(db, "SELECT * FROM sources WHERE filename = ?", [filename]);
        sourceId = source.id;
    }

    if (source.processed_step1) {
        console.log("  Step 1 already completed. Skipping.");
        db.close();
        return;
    }

    // 2. Extract Metadata (Quick look at first 3 pages)
    console.log("  Extracting Global Metadata...");
    const headerEnd = Math.min(3, totalPages);
    const headerPath = await createChunk(filePath, 0, headerEnd);

    let globalMeta = { has_models: false, num_exams: 1 };

    if (headerPath) {
        try {
            const part = await fileToGenerativePart(headerPath, "application/pdf");
            const result = await model.generateContent([METADATA_PROMPT, part]);
            const meta = await cleanJson(result.response.text());
            if (meta) {
                globalMeta = { ...globalMeta, ...meta };
                console.log(`  Identified: ${meta.subject} (${meta.academic_year}), Models: ${meta.has_models}`);
            }
        } catch (e) {
            console.error("  Metadata Error:", e);
        } finally {
            if (fs.existsSync(headerPath)) fs.unlinkSync(headerPath);
        }
    }

    // 3. Auto-Detect Page Ranges (using all pages if possible)
    console.log("  Detecting Page Ranges for Exams and Models...");

    const { GoogleAIFileManager } = require("@google/generative-ai/server");
    const fileManager = new GoogleAIFileManager(API_KEY);

    let uploadResult;
    try {
        uploadResult = await fileManager.uploadFile(filePath, {
            mimeType: "application/pdf",
            displayName: filename,
        });

        // Wait for active
        let file = await fileManager.getFile(uploadResult.file.name);
        while (file.state === "PROCESSING") {
            await new Promise(resolve => setTimeout(resolve, 3000));
            file = await fileManager.getFile(uploadResult.file.name);
        }

        if (file.state === "FAILED") throw new Error("File processing failed");

        const detectPrompt = PAGE_DETECT_PROMPT(globalMeta.num_exams || 1, totalPages, globalMeta.has_models);
        const result = await model.generateContent([
            detectPrompt,
            { fileData: { fileUri: uploadResult.file.uri, mimeType: uploadResult.file.mimeType } } as any
        ]);

        const ranges = await cleanJson(result.response.text());
        console.log("  AI Structure Response:", JSON.stringify(ranges, null, 2));

        // Save Backup
        const backupDir = path.join(path.dirname(filePath), "json_backup");
        if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
        const safeName = path.basename(filePath).replace(/[^a-zA-Z0-9.\-_]/g, '_');

        // Inject filename for ingestion
        if (ranges) ranges.source_filename = path.basename(filePath);

        fs.writeFileSync(path.join(backupDir, `structure_${safeName}.json`), JSON.stringify(ranges, null, 2));

        // Normalization
        let examsToProcess: any[] = [];
        if (ranges) {
            if (Array.isArray(ranges)) {
                examsToProcess = ranges;
            } else if (ranges.exams && Array.isArray(ranges.exams)) {
                examsToProcess = ranges.exams;
            } else if (ranges.exam) {
                examsToProcess = [ranges.exam];
            }
        }

        if (examsToProcess.length > 0) {
            console.log(`  Detected ${examsToProcess.length} exams.`);

            for (const ex of examsToProcess) {
                // Insert Exam
                await runQuery(db, `
                    INSERT INTO exams (
                        source_id, subject, academic_year, session, has_models, 
                        questions_page_start, questions_page_end, answers_page_start, answers_page_end,
                        answer_mode
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    sourceId,
                    ex.subject || "General",
                    ex.academic_year || "Unknown",
                    ex.session || "First Session",
                    ex.has_models ? 1 : 0,
                    ex.questions_page_start, ex.questions_page_end,
                    ex.answers_page_start, ex.answers_page_end,
                    ex.answer_mode || 'separate_page'
                ]);

                const examRow = await getQuery(db, "SELECT last_insert_rowid() as id");
                const examId = examRow.id;

                // Save Topics
                if (ex.topics && ex.topics.length > 0) {
                    console.log(`    Saving ${ex.topics.length} topics detected for this exam...`);
                    for (const t of ex.topics) {
                        await runQuery(db, `
                            INSERT INTO exam_topics (exam_id, topic_label, question_start, question_end, questions_page_start, questions_page_end, answers_page_start, answers_page_end)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        `, [examId, t.topic, t.start_q, t.end_q, t.questions_page_start, t.questions_page_end, t.answers_page_start, t.answers_page_end]);
                    }
                }

                if (ex.models && ex.models.length > 0) {
                    console.log(`    Processing ${ex.models.length} sub-models for this exam...`);
                    for (const m of ex.models) {
                        await runQuery(db, `
                            INSERT INTO models (
                                exam_id, model_name, 
                                questions_page_start, questions_page_end, 
                                answers_page_start, answers_page_end
                            )
                            VALUES (?, ?, ?, ?, ?, ?)
                        `, [
                            examId, m.model_name,
                            m.questions_page_start, m.questions_page_end,
                            m.answers_page_start, m.answers_page_end
                        ]);
                    }
                }
            }

            await runQuery(db, "UPDATE sources SET processed_step1 = 1, exams_count = ? WHERE id = ?", [ranges.exams.length, sourceId]);
            console.log("  Step 1 Success.");
        }

    } catch (e) {
        console.error("  Page Detection Error:", e);
    } finally {
        if (uploadResult) {
            try { await fileManager.deleteFile(uploadResult.file.name); } catch { }
        }
    }

    db.close();
}

// Recursive file search
function getFiles(dir: string, files: string[] = []) {
    const fileList = fs.readdirSync(dir);
    for (const file of fileList) {
        const lowerFile = file.toLowerCase();
        const fullPath = path.join(dir, file);

        // Skip temp and chunk files/dirs
        if (lowerFile.includes('chunk') || lowerFile.includes('temp_') || lowerFile === 'dist' || lowerFile === 'node_modules') {
            continue;
        }

        if (fs.statSync(fullPath).isDirectory()) {
            getFiles(fullPath, files);
        } else if (lowerFile.endsWith('.pdf')) {
            files.push(fullPath);
        }
    }
    return files;
}

// Main
async function main() {
    console.log(`Searching for PDFs in: ${INPUT_DIR}`);
    const files = getFiles(INPUT_DIR);
    console.log(`Found ${files.length} valid PDF files (filtered).`);

    // Log the first few to verify
    files.slice(0, 5).forEach(f => console.log(`  - ${path.basename(f)}`));

    // Verify limit
    const CONCURRENCY = Number(process.env.CONCURRENCY_LIMIT) || 10;
    console.log(`Starting concurrency with limit: ${CONCURRENCY}`);

    await runConcurrent(files, CONCURRENCY, async (file) => {
        await processFile(file);
    });
}

if (require.main === module) {
    main();
}

export { processFile };
