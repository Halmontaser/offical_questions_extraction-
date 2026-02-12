import sqlite3
conn = sqlite3.connect('e:/Books/output/question bank/questions_v2.db')
cursor = conn.cursor()
cursor.execute("DELETE FROM sources WHERE filename LIKE '%chunk%' OR filename LIKE '%temp_%'")
conn.commit()
print(f"Deleted {cursor.rowcount} rows")
conn.close()
