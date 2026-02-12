
import { execSync } from 'child_process';
import { processFile } from './extract_structure';
import { processSourceNoModels } from './extract_inline_content';
import { getDb, allQuery, getQuery } from './db';
import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config();

// Re-implement file getting logic to ensure we target the right files
const INPUT_DIR = process.env.PDF_SOURCE_DIR || "e:/Books/output/question bank/";

function getFiles(dir: string, files: string[] = []) {
    console.log(`Scanning: ${dir}`);
    if (!fs.existsSync(dir)) {
        console.error(`Directory not found: ${dir}`);
        return [];
    }
    if (!fs.existsSync(dir)) return [];

    const fileList = fs.readdirSync(dir);
    for (const file of fileList) {
        const lowerFile = file.toLowerCase();
        const fullPath = path.join(dir, file);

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

async function main() {
    console.log("Starting Specialized Extraction: No Models / Inline Answers (Parallel Batch Mode)...");

    const files = getFiles(INPUT_DIR);
    console.log(`Found ${files.length} candidate PDF files.`);

    const CONCURRENCY = Number(process.env.CONCURRENCY_LIMIT) || 10;
    console.log(`Concurrency Limit: ${CONCURRENCY}`);

    const db = getDb();

    // -------------------------------------------------------------
    // Phase 1: Structure Extraction (Parallel)
    // -------------------------------------------------------------
    console.log("\n--- Phase 1: Structure Extraction (Batch) ---");
    await runConcurrent(files, CONCURRENCY, async (file) => {
        try {
            await processFile(file);
        } catch (e) {
            console.error(`Error in Step 1 for ${path.basename(file)}:`, e);
        }
    });

    // -------------------------------------------------------------
    // Phase 2: Content Extraction (Parallel)
    // -------------------------------------------------------------
    console.log("\n--- Phase 2: Content Extraction (Batch) ---");

    // Refresh sources list from DB that need Step 2
    // We fetch all sources that have processed_step1=1 but processed_step2=0
    const sourcesToProcess = await allQuery(db, `
        SELECT id, filename FROM sources 
        WHERE processed_step1 = 1 AND processed_step2 = 0
    `);

    console.log(`Found ${sourcesToProcess.length} sources ready for Step 2.`);

    await runConcurrent(sourcesToProcess, CONCURRENCY, async (source: any) => {
        try {
            console.log(`Triggering Step 2 for: ${source.filename}`);
            await processSourceNoModels(source.id);
        } catch (e) {
            console.error(`Error in Step 2 for ${source.filename}:`, e);
        }
    });

    db.close();
    console.log("\nSpecialized Extraction Complete!");
}

if (require.main === module) {
    main().catch(e => console.error("Fatal Error:", e));
}
