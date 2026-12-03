// Sincroniza TALLAS del Excel (hoja ROPA) contra product_variants de PocketBase.
// Fuente: "PAGINA WEB-1 (1).xlsx", hoja ROPA, columnas UNITALLA / S / M / L / XL (valores embebidos abajo).
//
// Uso (desde la raiz del repo, .env con POCKETBASE_URL y credenciales superuser):
//   node scripts/tallas-sync.mjs           -> DRY-RUN: solo lee y muestra el plan
//   node scripts/tallas-sync.mjs --apply   -> crea las variantes de talla faltantes (clona una variante existente)
// Nunca borra ni modifica variantes; nunca deja price 0 (si la variante base tiene 0, usa el precio del producto).
import PocketBase from "pocketbase";

process.loadEnvFile(".env");
const APPLY = process.argv.includes("--apply");

// [nombre, [colores] (vacio = todos), [tallas]]. "Única" = UNITALLA. Sin tallas en el Excel => null.
// Nombres con typos del Excel corregidos (p.ej. "VESITDO" -> Vestido). Filas por color se repiten (Rocío).
const EXCEL = [
  ["Saco Algodón Hojas", [], ["Única"]],
  ["Saco Algodón Tigre", [], ["Única"]],
  ["Chamarra Mezclilla Monet", [], ["L"]],
  ["Chamarra Los Girasoles", [], ["M"]],
  ["Chamarra Figuras Geometricas", [], ["S"]],
  ["Vestido Valentina", ["Mezclilla"], ["S", "M"]],
  ["Vestido Rocío", ["Rosa"], ["M"]],
  ["Vestido Rocío", ["Mago"], ["S"]],
  ["Vestido Pechera", ["Rosa", "Café"], ["Única"]],
  ["Vestido Rufina", ["Vino"], ["M", "L", "XL"]],
  ["Vestido Espigas", ["Beige"], ["S"]],
  ["Vestido Helena", ["Beige"], ["S", "M", "L", "XL"]],
  ["Vestido Cruzado", ["Durazno"], ["Única"]],
  ["Vestido Camisa", ["Negro", "Azul"], ["Única"]],
  ["Vestido Lunares", ["Beige"], ["Única"]],
  ["Vestido Flores", ["Blanco"], ["Única"]],
  ["Vestido Flores", ["Azul"], ["Única"]],
  ["Vestido Café Estampado", ["Café"], ["Única"]],
  ["Vestido Grecas", ["Café"], ["S"]],
  ["Vestido Ojitos", ["Blanco"], ["Única"]],
  ["Vestido Hawaiano", ["Rosa"], ["Única"]],
  ["Vestido Anita", ["Blanco"], ["Única"]],
  ["Vestido Eustolia", ["Blanco"], ["XL"]],
  ["Vestido Bernarda", ["Blanco"], ["S"]],
  ["Vestido Negro Palmera Bordado", ["Negro"], ["S", "M", "L"]], // Excel: "VESITDO NEGRO PALMERA BORDADO"
  ["Vestido Largo Verde Palmera", ["Verde"], ["Única"]],
  ["Kaftan Ocre Palmera", ["Ocre"], ["Única"]],
  ["Vestido Ocre Oscuro", [], null],
  ["Vestido Verde", [], null],
  ["Vestido Azul", [], null],
  ["Vestido Arena", [], null],
  ["Huipil de Betaza", [], ["Única"]],
  ["Blusa Betaza", [], ["Única"]],
  ["Blusa Telar", [], null],
  ["Huipil Oaxaca Corto", [], null],
  ["Huipil Oaxaca Largo", [], null],
  ["Palazzo", ["Ocre", "Azul"], ["S", "M", "L"]],
  ["Overol", ["Negro"], ["M", "L"]],
  ["Palazzo Amarres", [], ["Única"]],
  ["Pantalon Lino Crudo", [], ["S", "M", "L"]],
];

const pb = new PocketBase(process.env.POCKETBASE_URL);
await pb.collection("_superusers").authWithPassword(
  process.env.POCKETBASE_SUPERUSER_EMAIL,
  process.env.POCKETBASE_SUPERUSER_PASSWORD,
);

const norm = (s) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const sizeKey = (s) => norm(s) === "unico" || norm(s) === "unica" || norm(s) === "unitalla" ? "unica" : norm(s);
const log = (...a) => console.log(APPLY ? "[APPLY]" : "[DRY]", ...a);
const ORDER = ["unica", "s", "m", "l", "xl"];
const bySize = (a, b) => ORDER.indexOf(sizeKey(a)) - ORDER.indexOf(sizeKey(b));

try {
  const ROPA_CATS = new Set(["blusas", "chamarras", "huipiles", "vestidos", "pantalones-y-shorts"]);
  const cats = await pb.collection("categories").getFullList();
  const ropaIds = new Set(cats.filter((c) => ROPA_CATS.has(c.slug)).map((c) => c.id));
  const products = (await pb.collection("products").getFullList({ sort: "name" })).filter((p) => ropaIds.has(p.category));
  const variants = await pb.collection("product_variants").getFullList();
  const rows = [];
  const ambiguous = [];
  const seen = new Set();

  for (const p of products) {
    const excelRows = EXCEL.filter(([n]) => norm(n) === norm(p.name));
    const vs = variants.filter((v) => v.product === p.id);
    if (!excelRows.length) {
      if (vs.some((v) => v.size)) ambiguous.push(`${p.id} | ${p.name}: sin fila en Excel (no se toca). DB: ${[...new Set(vs.map((v) => v.size))].join(",")}`);
      continue;
    }
    seen.add(norm(p.name));
    const colors = [...new Set(vs.map((v) => v.color))];
    const excelSizes = (rowsFor) => [...new Set(rowsFor.flatMap(([, , s]) => s ?? []))];
    const noSizes = excelRows.every(([, , s]) => s === null);
    const dbAll = [...new Set(vs.map((v) => v.size))].sort(bySize);
    const planned = [];

    if (noSizes) {
      ambiguous.push(`${p.id} | ${p.name}: Excel sin tallas; DB tiene ${dbAll.join(",") || "(nada)"}. Sin cambios.`);
      rows.push([p.name, "(sin talla en Excel)", dbAll.join(",") || "-", "sin cambios"]);
      continue;
    }

    for (const c of colors) {
      const own = excelRows.filter(([, cols]) => cols.some((x) => norm(x) === norm(c)));
      const rowsFor = c === "" ? excelRows : own.length ? own : excelRows.filter(([, cols]) => cols.length === 0).length ? excelRows.filter(([, cols]) => cols.length === 0) : excelRows;
      if (c !== "" && !own.length && excelRows.some(([, cols]) => cols.length))
        ambiguous.push(`${p.id} | ${p.name}: color DB "${c}" no aparece en Excel (${excelRows.flatMap(([, x]) => x).join(",")}); se usan tallas de todas las filas.`);
      const want = excelSizes(rowsFor);
      const have = vs.filter((v) => v.color === c).map((v) => v.size);
      for (const s of want) {
        if (have.some((h) => sizeKey(h) === sizeKey(s))) continue;
        const base = vs.find((v) => v.color === c) ?? vs[0];
        const price = Number(base?.price) > 0 ? Number(base.price) : Number(p.price);
        if (!base || !(price > 0)) { ambiguous.push(`${p.id} | ${p.name}: no se puede clonar ${c}/${s} (sin base o precio 0).`); continue; }
        planned.push({ c, s, base, price });
      }
      const extra = have.filter((h) => !want.some((s) => sizeKey(s) === sizeKey(h)));
      if (extra.length) ambiguous.push(`${p.id} | ${p.name} [${c || "-"}]: DB tiene tallas ${extra.join(",")} que el Excel no lista (no se borran).`);
    }

    const xl = [...new Set(excelRows.flatMap(([, , s]) => s ?? []))].sort(bySize);
    rows.push([p.name, xl.join(","), dbAll.join(","), planned.length ? "crear " + planned.map((x) => `${x.c || "-"}/${x.s}`).join(", ") : "sin cambios"]);

    for (const x of planned) {
      const { id, collectionId, collectionName, created, updated, expand, ...data } = x.base;
      log("create variant", p.id, x.c || "-", x.s, "price", x.price);
      if (APPLY) await pb.collection("product_variants").create({ ...data, size: x.s, price: x.price });
    }
  }

  for (const [n] of EXCEL) if (!seen.has(norm(n))) ambiguous.push(`Excel "${n}" no tiene producto en DB.`);

  console.log("\nProducto | Excel | DB | Cambio");
  for (const r of rows) console.log(r.join(" | "));
  console.log("\nAMBIGUO / REVISAR:");
  for (const a of [...new Set(ambiguous)]) console.log(" -", a);
  console.log(APPLY ? "\n[APPLY] terminado." : "\n[DRY] nada escrito. Usar --apply para crear.");
} catch (e) {
  console.error("tallas-sync fallo:", e);
  process.exitCode = 1;
}
