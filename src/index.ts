
import { execSync } from 'child_process';

console.log("Starting Two-Step Extraction...");

try {
    console.log("\n--- Step 1: Structure Extraction ---");
    execSync('npx ts-node src/extract_structure.ts', { stdio: 'inherit' });

    console.log("\n--- Step 2: Content Extraction ---");
    execSync('npx ts-node src/extract_content.ts', { stdio: 'inherit' });

    console.log("\nExtraction Complete!");
} catch (e) {
    console.error("Extraction Failed:", e);
    process.exit(1);
}
