
import * as fs from 'fs';
import * as path from 'path';
import { getDb, runQuery, getQuery, allQuery } from './db';
import * as dotenv from 'dotenv';

dotenv.config();

const INPUT_DIR = process.env.PDF_SOURCE_DIR || "e:/Books/output/question bank/extraction_tasks";

function getJsonFiles(dir: string, files: string[] = []) {
    if (!fs.existsSync(dir)) return files;
    const items = fs.readdirSync(dir);
    for (const item of items) {
        const fullPath = path.join(dir, item);
        if (item === 'node_modules' || item === 'dist' || item === '.git') continue;

        if (fs.statSync(fullPath).isDirectory()) {
            getJsonFiles(fullPath, files);
        } else if (item.endsWith('.json')) {
            if (item.startsWith('structure_') || item.startsWith('backup_')) {
                files.push(fullPath);
            }
        }
    }
    return files;
}

function getSafeName(filename: string): string {
    return filename.replace(/[^a-z0-9]/gi, '_').toLowerCase();
}

async function ingestBackups() {
    // 1. Scan INPUT_DIR (Source files location)
    console.log(`Scanning ${INPUT_DIR} recursively for backups...`);
    let allFiles = getJsonFiles(INPUT_DIR);

    // 2. Scan ts_extraction/json_backup (Hardcoded Step 2 location)
    const step2BackupDir = path.join(__dirname, '../json_backup');
    if (fs.existsSync(step2BackupDir)) {
        console.log(`Scanning ${step2BackupDir} for Step 2 backups...`);
        const step2Files = getJsonFiles(step2BackupDir);
        allFiles = [...allFiles, ...step2Files];
    }

    const structureFiles = allFiles.filter(f => path.basename(f).startsWith('structure_'));
    const contentFiles = allFiles.filter(f => path.basename(f).startsWith('backup_'));

    console.log(`Found ${structureFiles.length} structure files and ${contentFiles.length} content files.`);

    const db = getDb();

    // ---------------------------------------------------------
    // PHASE 1: Restore Structure (Sources, Exams, Topics)
    // ---------------------------------------------------------
    console.log("\nPHASE 1: Restoring Structure...");

    // Map safe_filename -> Source ID (to help Phase 2)
    const sourceMap = new Map<string, number>();

    // 0. Pre-load existing sources from DB to handle cases where structure file is missing
    const existingSources = await allQuery(db, "SELECT id, filename FROM sources");
    for (const src of existingSources) {
        sourceMap.set(getSafeName(src.filename), src.id);
    }
    console.log(`Loaded ${existingSources.length} existing sources from DB.`);

    for (const filePath of structureFiles) {
        try {
            const content = fs.readFileSync(filePath, 'utf-8');
            const data = JSON.parse(content);
            const filename = data.source_filename;

            if (!filename) {
                console.warn(`Skipping ${path.basename(filePath)}: No 'source_filename'.`);
                continue;
            }

            console.log(`  Restoring Structure for: ${filename}`);

            // 1. Ensure Source
            let source = await getQuery(db, "SELECT * FROM sources WHERE filename = ?", [filename]);
            if (!source) {
                await runQuery(db, "INSERT INTO sources (filename, total_pages, to_process, grade) VALUES (?, 0, 1, 9)", [filename]);
                source = await getQuery(db, "SELECT * FROM sources WHERE filename = ?", [filename]);
            }

            const sourceId = source.id;
            sourceMap.set(getSafeName(filename), sourceId);

            // 2. Wipe Existing Exams for Clean Restore (Optional but safer for consistency)
            // console.log(`    Clearing existing exams for clean restore...`);
            // await runQuery(db, "DELETE FROM exams WHERE source_id = ?", [sourceId]); 
            // NOTE: Deleting exams will delete paramteric questions via cascade if configured, 
            // but strict SQLite might not cascade unless ENABLED. 
            // For now, let's assume we WANT to overwrite.
            // But if we delete, we lose valid ID references if generic ID usage elsewhere.
            // However, Phase 2 relies on re-mapping, so it should be fine.

            // Check current exams, if they exist and match count, maybe skip?
            // For resilience, let's just wipe and recreate to ensure 'structure_*.json' is the Source of Truth.
            await runQuery(db, "DELETE FROM exams WHERE source_id = ?", [sourceId]);

            // 3. Insert Exams
            let examsData = [];
            if (Array.isArray(data)) examsData = data;
            else if (data.exams) examsData = data.exams;
            else if (data.exam) examsData = [data.exam];

            for (const ex of examsData) {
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

                const examObj = await getQuery(db, "SELECT last_insert_rowid() as id");
                const examId = examObj.id;

                if (ex.topics) {
                    for (const t of ex.topics) {
                        await runQuery(db, `
                            INSERT INTO exam_topics (exam_id, topic_label, question_start, question_end, questions_page_start, questions_page_end, answers_page_start, answers_page_end)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        `, [examId, t.topic, t.start_q, t.end_q, t.questions_page_start, t.questions_page_end, t.answers_page_start, t.answers_page_end]);
                    }
                }
            }

            await runQuery(db, "UPDATE sources SET processed_step1 = 1 WHERE id = ?", [sourceId]);

        } catch (e) {
            console.error(`  Error restoring ${path.basename(filePath)}:`, e);
        }
    }

    // ---------------------------------------------------------
    // PHASE 2: Restore Content (Sections, Questions)
    // ---------------------------------------------------------
    console.log("\nPHASE 2: Restoring Content...");

    for (const filePath of contentFiles) {
        try {
            const basename = path.basename(filePath);
            // Filename: backup_{safeName}_{safeTask}.json
            // safeTask = Exam_{id}_Topic_{label} OR Exam_{id}_p{start}_{end}

            // 1. Identify Source
            // We need to parse the filename to split safeName and safeTask.
            // This is ambiguous if safeName contains underscores.
            // Strategy: Iterate all known safeNames from Phase 1 (sourceMap) and see which one matches the prefix.

            let matchedSourceId = null;
            let matchedSafeName = "";
            let remainingSuffix = "";

            for (const [sName, sId] of sourceMap.entries()) {
                const prefix = `backup_${sName}_`;
                if (basename.startsWith(prefix)) {
                    // Found a potential match. Pick the longest match if multiple?
                    if (sName.length > matchedSafeName.length) {
                        matchedSafeName = sName;
                        matchedSourceId = sId;
                        remainingSuffix = basename.substring(prefix.length).replace('.json', '');
                    }
                }
            }

            if (!matchedSourceId) {
                // Try to find source from DB if not in map (e.g. structure file missing but source exists)
                // Skip for now to save complexity.
                console.warn(`  Skipping ${basename}: Cannot identify source (Structure might be missing).`);
                continue;
            }

            console.log(`  Processing ${basename} (Source ID: ${matchedSourceId})...`);
            const content = fs.readFileSync(filePath, 'utf-8');
            const data = JSON.parse(content);

            if (!data.sections) continue;

            // 2. Identify Target Exam
            // Suffix format: Exam_{oldId}_Topic_{label} ...
            // We can't trust {oldId}. We must map by logic.

            // Get current exams for this source
            const currentExams = await allQuery(db, "SELECT * FROM exams WHERE source_id = ?", [matchedSourceId]);
            if (currentExams.length === 0) continue;

            let targetExam = currentExams[0]; // Default to first if single
            // If multiple exams, we need to guess.
            // But 'extractor' logic usually processes exams sequentially.
            // If we have "Exam_123_...", maybe we can't link validation.
            // However, usually extraction creates ONE exam per source unless 'has_models' or multiple sessions.
            // If multiple sessions, we might be in trouble without robust mapping.
            // For now, let's assume specific topics help disambiguate OR just use the first valid exam.

            // 3. Identify Target Topic (if applicable)
            let targetTopicId = null;
            const currentTopics = await allQuery(db, "SELECT * FROM exam_topics WHERE exam_id = ?", [targetExam.id]);

            if (remainingSuffix.includes('_Topic_')) {
                // extract label from suffix? "Exam_99_Topic_Sets_and_Logic"
                // The label is at the end.
                // But simplified: Just check if any topic label from DB is contained in the data/sections?
                // The JSON data 'sections' usually contains 'sub_subject' which matches topic.
            }

            // 4. Insert Questions
            for (const section of data.sections) {
                // Find or Create Section
                // Check if section name matches a topic?
                let subSubject = section.sub_subject || section.section_name;

                // Try to link to a topic in DB to set 'extracted=1'
                const matchedTopic = currentTopics.find(t =>
                    t.topic_label.toLowerCase().includes(String(subSubject).toLowerCase()) ||
                    String(subSubject).toLowerCase().includes(t.topic_label.toLowerCase())
                );

                if (matchedTopic) {
                    subSubject = matchedTopic.topic_label;
                    targetTopicId = matchedTopic.id;
                }

                // Insert Section
                await runQuery(db, `
                    INSERT INTO sections (exam_id, model_id, section_name, sub_subject, instruction_text)
                    VALUES (?, NULL, ?, ?, ?)
               `, [targetExam.id, section.section_name, subSubject, section.instruction_text]);

                const sectionRow = await getQuery(db, "SELECT last_insert_rowid() as id");
                const sectionId = sectionRow.id;

                // Insert Questions
                for (const q of section.questions || []) {
                    await runQuery(db, `
                        INSERT INTO questions (
                            section_id, question_number, question_text, 
                            options, solution, explanation, question_type, raw_json
                        )
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    `, [
                        sectionId,
                        String(q.question_number),
                        q.question_text,
                        JSON.stringify(q.options || []),
                        q.solution,
                        q.explanation,
                        q.question_type || 'mcq',
                        JSON.stringify(q)
                    ]);
                }

                if (matchedTopic) {
                    await runQuery(db, "UPDATE exam_topics SET extracted = 1 WHERE id = ?", [matchedTopic.id]);
                }
            }

            // Mark Exam as extracted if we found data
            await runQuery(db, "UPDATE exams SET extracted = 1 WHERE id = ?", [targetExam.id]);
            await runQuery(db, "UPDATE sources SET processed_step2 = 1 WHERE id = ?", [matchedSourceId]);

        } catch (e) {
            console.error(`  Error restoring content ${path.basename(filePath)}:`, e);
        }
    }

    db.close();
    console.log("Ingestion Complete.");
}

if (require.main === module) {
    console.log("Starting Ingestion Script...");
    ingestBackups().catch(e => console.error("Fatal Error:", e));
}
