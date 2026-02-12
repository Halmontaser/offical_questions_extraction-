
import sqlite3

def clean():
    conn = sqlite3.connect('e:/Books/output/question bank/questions_v2.db')
    cursor = conn.cursor()
    
    # Let's see what we have
    cursor.execute("SELECT id, filename FROM sources")
    rows = cursor.fetchall()
    
    bad_source_ids = []
    for sid, fname in rows:
        # If it looks like a chunk or temp file
        if 'chunk' in fname.lower() or 'temp' in fname.lower() or fname.startswith('temp_'):
            bad_source_ids.append(sid)
            print(f"To Delete: {fname}")

    if not bad_source_ids:
        print("No bad sources found.")
        return

    print(f"Cleaning up {len(bad_source_ids)} bad sources...")

    # Cascading delete
    cursor.execute(f"DELETE FROM questions WHERE section_id IN (SELECT id FROM sections WHERE exam_id IN (SELECT id FROM exams WHERE source_id IN ({','.join(map(str, bad_source_ids)) })))")
    cursor.execute(f"DELETE FROM sections WHERE exam_id IN (SELECT id FROM exams WHERE source_id IN ({','.join(map(str, bad_source_ids)) }))")
    cursor.execute(f"DELETE FROM models WHERE exam_id IN (SELECT id FROM exams WHERE source_id IN ({','.join(map(str, bad_source_ids)) }))")
    cursor.execute(f"DELETE FROM exams WHERE source_id IN ({','.join(map(str, bad_source_ids)) })")
    cursor.execute(f"DELETE FROM sources WHERE id IN ({','.join(map(str, bad_source_ids)) })")
    
    conn.commit()
    
    cursor.execute("SELECT count(*) FROM sources")
    print(f"Cleanup done. Total sources remaining: {cursor.fetchone()[0]}")
    conn.close()

if __name__ == "__main__":
    clean()
