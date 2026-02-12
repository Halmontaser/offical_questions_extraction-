import { spawn } from 'child_process';
import { getDb, getQuery } from './db';

async function runScript(scriptPath: string): Promise<number> {
    return new Promise((resolve) => {
        console.log(`\n>>> Starting: ${scriptPath}`);
        const proc = spawn('npx', ['ts-node', scriptPath], {
            stdio: 'inherit',
            shell: true
        });

        proc.on('close', (code) => {
            console.log(`>>> Finished ${scriptPath} with code: ${code}`);
            resolve(code || 0);
        });
    });
}

async function hasPendingWork(): Promise<boolean> {
    const db = getDb();
    try {
        const pendingStep1 = await getQuery(db, "SELECT count(*) as count FROM sources WHERE processed_step1 = 0");
        const pendingStep2 = await getQuery(db, "SELECT count(*) as count FROM sources WHERE processed_step1 = 1 AND processed_step2 = 0");
        db.close();
        return (pendingStep1.count > 0 || pendingStep2.count > 0);
    } catch (e) {
        db.close();
        return false;
    }
}

async function main() {
    console.log("=== Starting Automated Extraction Coordinator (Grade 9) ===");

    let cycle = 1;
    while (true) {
        console.log(`\n--- Cycle ${cycle} Start ---`);

        // Step 1: Structure Extraction
        await runScript('src/extract_structure.ts');

        // Step 2: Content Extraction
        await runScript('src/extract_content.ts');

        console.log(`\n--- Cycle ${cycle} Complete ---`);

        if (await hasPendingWork()) {
            console.log("Found pending work. Starting next cycle in 10s...");
            await new Promise(resolve => setTimeout(resolve, 10000));
            cycle++;
        } else {
            console.log("No more pending work found in database.");
            break;
        }
    }

    console.log("=== All PDFs Processed Successfully ===");
}

main();
