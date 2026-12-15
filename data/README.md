# data/ — ficheiros locais de trabalho

Coloca aqui a folha de cálculo exportada (`.xlsx`), por exemplo `expenses.xlsx`.

Fluxo acordado:

1. Na Google Sheet: **Ficheiro → Transferir → Microsoft Excel (.xlsx)**.
2. Guarda o ficheiro nesta pasta (`data/expenses.xlsx`).
3. Corre `python3 scripts/build_finance_data.py` — gera `finance-data.json`
   na raiz do projeto (é esse ficheiro que o site vai consumir).
4. Opcional: `python3 scripts/xlsx_dump.py` para inspecionar as folhas em bruto
   (`data/dump/` + `data/dump/summary.txt`).

Privacidade: `data/*.xlsx` e `data/dump/` estão no `.gitignore` — nada disto vai
para o GitHub público. Se quiseres versionar os números, versiona apenas
`finance-data.json` (que é gerado e revisto por ti).
