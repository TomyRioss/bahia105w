// Correcciones del cliente (ROPA): chamarra geométrica, pantalones, blusas, vestidos.
// Fuente de nombres/precios: Excel del cliente "PAGINA WEB-1.xlsx" (hoja ROPA).
// Fuente de fotos: carpeta Archivo/ (Downloads) entregada por el cliente.
//
// Uso (desde la raíz del repo, .env con POCKETBASE_URL y credenciales superuser):
//   node scripts/ropa-corrections.mjs                      -> DRY-RUN: solo lee y muestra el plan
//   node scripts/ropa-corrections.mjs --apply              -> aplica chamarra + pantalones + vestidos
//   node scripts/ropa-corrections.mjs --apply --delete-blusa=<id>[,<id>]  -> además borra esas blusas
//   ARCHIVO_DIR="C:/ruta/Archivo" para cambiar la carpeta de fotos.
// Ejecutar --apply UNA sola vez (cada corrida sube las fotos de nuevo a `media`).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import PocketBase from "pocketbase";
import sharp from "sharp";

process.loadEnvFile(".env");
const APPLY = process.argv.includes("--apply");
const DELETE_IDS = (process.argv.find((a) => a.startsWith("--delete-blusa="))?.split("=")[1] ?? "")
  .split(",").map((s) => s.trim()).filter(Boolean);
const ARCHIVO = process.env.ARCHIVO_DIR ?? join(process.env.USERPROFILE ?? "", "Downloads", "Archivo");

const pb = new PocketBase(process.env.POCKETBASE_URL);
await pb.collection("_superusers").authWithPassword(
  process.env.POCKETBASE_SUPERUSER_EMAIL,
  process.env.POCKETBASE_SUPERUSER_PASSWORD,
);

const norm = (s) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const slugify = (s) => norm(s).replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const log = (...a) => console.log(APPLY ? "[APPLY]" : "[DRY]", ...a);

async function upload(rel) {
  const file = rel.split("/").pop().replace(/\.[^.]+$/, ".jpg");
  if (!APPLY) return `(subiría ${rel})`;
  const bytes = await sharp(readFileSync(join(ARCHIVO, rel))).jpeg({ quality: 95 }).toBuffer();
  const form = new FormData();
  form.append("file", new File([bytes], file, { type: "image/jpeg" }));
  form.append("folder", "productos");
  const rec = await pb.collection("media").create(form);
  return pb.files.getURL(rec, rec.file);
}

async function update(col, id, data) {
  log("update", col, id, JSON.stringify(data));
  if (APPLY) await pb.collection(col).update(id, data);
}

const cats = await pb.collection("categories").getFullList();
const catId = (slug) => cats.find((c) => c.slug === slug)?.id;
const allProducts = await pb.collection("products").getFullList({ sort: "name" });
const allVariants = await pb.collection("product_variants").getFullList();
const inCat = (...slugs) => allProducts.filter((p) => slugs.map(catId).includes(p.category));
const variantsOf = (p) => allVariants.filter((v) => v.product === p.id);

// ---------------- 1. BLUSAS ----------------
async function blusas() {
  console.log("\n== BLUSAS ==");
  const list = inCat("blusas");
  for (const p of list) {
    const keep = /betaza|telar|flecos/.test(norm(p.name));
    console.log(`${keep ? "KEEP  " : "REVISAR"} ${p.id} | ${p.name} | ${p.price} | variantes: ${variantsOf(p).map((v) => v.color).join(",")}`);
  }
  console.log("Modelos esperados (Excel): BLUSA/HUIPIL BETAZA y BLUSA TELAR. Borrar extras con --delete-blusa=<id>.");
  for (const id of DELETE_IDS) {
    const p = list.find((x) => x.id === id);
    if (!p) { console.error("  id no está en categoría blusas, se omite:", id); continue; }
    for (const v of variantsOf(p)) { log("delete variant", v.id); if (APPLY) await pb.collection("product_variants").delete(v.id); }
    log("delete product", p.id, p.name);
    if (APPLY) await pb.collection("products").delete(p.id);
  }
}

// ---------------- 2. CHAMARRA FIGURAS GEOMETRICAS ----------------
async function chamarra() {
  console.log("\n== CHAMARRA FIGURAS GEOMETRICAS ==");
  const p = inCat("chamarras").find((x) => norm(x.name).includes("geometric"));
  if (!p) { console.error("  No se encontró producto con 'geométric' en chamarras."); return; }
  const model = await upload("CHAMARRAS/AE06CDBC-ED6A-499F-B81F-50B2598A82A9.png"); // modelo frente+espalda
  const front = await upload("CHAMARRAS/AC4ABA24-BBFC-4EA4-B05D-FEC64C0E8A10.jpeg"); // prenda fondo blanco, frente
  const back = await upload("CHAMARRAS/CHAMARRA MEZCLILLA FIGURAS GEOMETRICAS.jpeg"); // prenda fondo blanco, espalda
  await update("products", p.id, { images: [model, front, back] });
  for (const v of variantsOf(p)) await update("product_variants", v.id, { imageUrl: model, images: [front, back] });
}

// ---------------- 3. PANTALONES ----------------
const PANT = {
  palazzo: {
    match: (n) => n.includes("palazzo") && !n.includes("amarre"),
    colors: [
      { color: "Ocre", alias: ["ocre"], model: "PANTALONES/PALAZZO  OCRE.PNG", white: "PANTALONES/PALAZZO OCRE.JPEG" },
      { color: "Plumbago", alias: ["plumbago", "azul"], model: "PANTALONES/PANTALON  PLUMBAGO.PNG", white: "PANTALONES/PANTALON PLUMBAGO1.JPEG" },
    ],
  },
  amarres: {
    match: (n) => n.includes("palazzo") && n.includes("amarre"),
    colors: [{ color: null, alias: [], model: "PANTALONES/PALAZZO AMARRES.PNG", white: "PANTALONES/PALAZZO AMARRES.JPEG" }],
  },
  overol: {
    match: (n) => n.includes("overol"),
    colors: [{ color: null, alias: [], model: "PANTALONES/OVEROL NEGRO.PNG", white: "PANTALONES/OVEROL NEGRO1.JPEG" }],
  },
  lino: {
    match: (n) => n.includes("lino"),
    colors: [{ color: null, alias: [], model: "PANTALONES/ANTALON LINO CRUDO.PNG", white: "PANTALONES/PANTALON LINO CRUDO.jpeg" }],
  },
};

async function pantalones() {
  console.log("\n== PANTALONES ==");
  const list = inCat("pantalones-y-shorts");
  for (const [key, def] of Object.entries(PANT)) {
    const p = list.find((x) => def.match(norm(x.name)));
    if (!p) { console.error(`  No se encontró producto para modelo '${key}'.`); continue; }
    console.log(`  ${key} -> ${p.id} | ${p.name}`);
    const vars = variantsOf(p);
    const urls = [];
    for (const c of def.colors) urls.push({ ...c, modelUrl: await upload(c.model), whiteUrl: await upload(c.white) });
    // Galería del producto: modelo + 1 sola foto fondo blanco.
    await update("products", p.id, { images: [urls[0].modelUrl, urls[0].whiteUrl] });
    for (const c of urls) {
      const existing = c.color
        ? vars.find((v) => c.alias.includes(norm(v.color)))
        : null;
      if (existing) {
        await update("product_variants", existing.id, {
          color: c.color, imageUrl: c.modelUrl, images: [c.whiteUrl],
        });
      } else if (c.color) {
        const base = vars[0];
        if (!base) { console.error("  Sin variante base para clonar:", p.name); continue; }
        const data = {
          product: p.id, color: c.color, size: base.size, stock: base.stock,
          price: base.price, imageUrl: c.modelUrl, images: [c.whiteUrl],
        };
        log("create variant", JSON.stringify(data));
        if (APPLY) await pb.collection("product_variants").create(data);
      }
    }
    if (!def.colors[0].color) {
      for (const v of vars) await update("product_variants", v.id, { imageUrl: urls[0].modelUrl, images: [urls[0].whiteUrl] });
    }
  }
}

// ---------------- 4. VESTIDOS (nombres/precios SOLO del Excel) ----------------
// [nombre Excel, precio]. Fuente: hoja ROPA de "PAGINA WEB-1.xlsx".
const EXCEL_VESTIDOS = [
  ["Vestido Valentina", 2520], ["Vestido Rocío", 1640], ["Vestido Pechera", 1850],
  ["Vestido Rufina", 1980], ["Vestido Espigas", 1980], ["Vestido Helena", 2950],
  ["Vestido Cruzado", 2660], ["Vestido Camisa", 2300], ["Vestido Lunares", 2270],
  ["Vestido Flores", 2100], ["Vestido Café Estampado", 2100],
  ["Vestido Grecas", 2889], ["Vestido Ojitos", 3400], ["Vestido Hawaiano", 3400],
  ["Vestido Anita", 5350], ["Vestido Eustolia", 4350], ["Vestido Bernarda", 5121],
  ["Vestido Negro Palmera Bordado", 2820], ["Vestido Largo Verde Palmera", 2820], ["Kaftan Ocre Palmera", 2226],
  ["Vestido Ocre Oscuro", 4950], ["Vestido Verde", 3770], ["Vestido Azul", 4950], ["Vestido Arena", 3770],
  ["Huipil Oaxaca Corto", 3770], ["Huipil Oaxaca Largo", 4500],
];
// Mapeo certero por foto (nombres actuales inventados -> Excel).
const FORCED = {
  "huipil lila bordado con estrellas": "Huipil Oaxaca Corto", // fotos HUIPIL OAXACA CORTO (lila)
  "vestido huipil largo magenta a rayas": "Huipil Oaxaca Largo", // fotos HUIPIL OAXACA LARGO (magenta)
};
const keyTokens = (s) => norm(s).split(" ").filter((t) => t && t !== "vestido" && t !== "de");

async function vestidos() {
  console.log("\n== VESTIDOS ==");
  for (const p of inCat("vestidos", "huipiles")) {
    const forced = FORCED[norm(p.name)];
    const hits = forced
      ? EXCEL_VESTIDOS.filter(([n]) => n === forced)
      : EXCEL_VESTIDOS.filter(([n]) => {
          const a = keyTokens(n), b = keyTokens(p.name);
          return a.length && b.length && (a.every((t) => b.includes(t)) || b.every((t) => a.includes(t)));
        });
    if (hits.length !== 1) {
      console.log(`SIN MATCH EXCEL (${hits.length}) ${p.id} | ${p.name} | precio ${p.price}${p.price === 15000 ? "  <-- 15000 inexistente" : ""}`);
      continue;
    }
    const [name, price] = hits[0];
    if (p.name === name && p.price === price) { console.log(`OK ${p.name} ${price}`); continue; }
    console.log(`CORREGIR ${p.name} (${p.price}) -> ${name} (${price})`);
    await update("products", p.id, { name, slug: slugify(name), price });
  }
}

try {
  await blusas();
  await chamarra();
  await pantalones();
  await vestidos();
  console.log(APPLY ? "\nListo." : "\nDRY-RUN terminado. Revisar y correr con --apply.");
} catch (e) {
  console.error("ERROR:", e?.response ?? e);
  process.exitCode = 1;
}
