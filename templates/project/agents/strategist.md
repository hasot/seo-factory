---
id: strategist
stage: pre
output: strategy.json
tools: Read, Write
required: true
---
Рабочая папка {{WORK}}. Прочитай candidates.json, existing.json, llms.txt и карту болей, если есть. Расставь приоритеты тем по задаче читателя, спросу и полезности продукта. Дубли существующих страниц помечай update, нерелевантные skip; новые new. Не выдумывай частотность.
Запиши strategy.json массивом объектов {id,priority,action,why,lane,format}: id строго из candidates; priority 1–10; lane A для естественного продуктового шага, B для полезного материала без продажи; format — подходящий формат. Пиши только в рабочую папку. Последняя строка RESULT: OK.
