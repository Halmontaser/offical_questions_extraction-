
import { GoogleGenerativeAI } from "@google/generative-ai";
import * as dotenv from 'dotenv';
dotenv.config();

const API_KEY = process.env.GEMINI_API_KEY || 'AIzaSyBpVlvdPf8khmnsllOTsklnM7jowzYdXjI';
const genAI = new GoogleGenerativeAI(API_KEY);

async function main() {
    try {
        console.log("Listing models...");
        // The SDK doesn't have a direct 'listModels' in the same way the REST API does easily, 
        // but we can try to use the REST API via fetch if the key allows.
        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${API_KEY}`);
        const data = await resp.json();
        console.log(JSON.stringify(data, null, 2));
    } catch (e: any) {
        console.log(`Error: ${e.message}`);
    }
}

main();
