// Correcciones del cliente (ACCESORIOS).
// Fuente de datos: Excel del cliente "PAGINA WEB-1 (1).xlsx" (hojas BOLSAS y JOYERIA).
// Fuente de fotos: Archivo/ACCESORIOS (Downloads) entregada por el cliente.
//
// Uso (desde la raiz del repo, .env con POCKETBASE_URL y credenciales superuser):
//   node scripts/accesorios-corrections.mjs                -> DRY-RUN: solo lee y muestra el plan
//   node scripts/accesorios-corrections.mjs --apply        -> escribe en PocketBase
//   --only=bolsa|talavera|arete  corre solo ese paso
//   --arete-swap  invierte la asignacion de las 2 variantes de Arete Elemental (ver nota abajo)
//   ARCHIVO_DIR="C:/ruta/Archivo" para cambiar la carpeta de fotos.
// Ejecutar --apply UNA sola vez (cada corrida sube las fotos de nuevo a `media`).
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import PocketBase from "pocketbase";
import sharp from "sharp";

process.loadEnvFile(".env");
const APPLY = process.argv.includes("--apply");
const ONLY = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1];
const want = (k) => !ONLY || ONLY === k;
const ARETE_SWAP = process.argv.includes("--arete-swap");
const ARCHIVO = process.env.ARCHIVO_DIR ?? join(process.env.USERPROFILE ?? "", "Downloads", "Archivo");
const FOTOS = join(ARCHIVO, "ACCESORIOS");

// ---------------- Datos del Excel (verbatim) ----------------
// BOLSAS: BOLSA DE PALMA BORDADA -> CHICA 670, GRANDE 870.
const BOLSA_PALMA = { match: "bolsa de palma bordada", prices: { chica: 670, grande: 870 } };
// JOYERIA: ARETE ELEMENTAL, dos modelos (nombre del Excel / codigo / precio / descripcion).
const ARETES = [
  { code: "LVTE A02", price: 1276, desc: "ARETE DE 1 SOLO CIRCULO GRANDE CON TIRA DE PIEL Y DETALLE DE ORO EN EL BROCHE" },
  { code: "LVTE A01", price: 1044, desc: "ARETE DE DOCLE CIRCULO DE TALAVERA CHICO,UNIDO POR UNA TIRA DE PIEL." },
];
// JOYERIA TALAVERA: foto de modelo por color.
const MODEL_PHOTO = {
  mostaza: "FOTO COMPLEMENTO JOYERIA MOSTAZA.JPG",
  aqua: "FOTO DE COMPLEMENTO DE LINEA AQUA.JPG",
};

const pb = new PocketBase(process.env.POCKETBASE_URL);
await pb.collection("_superusers").authWithPassword(
  process.env.POCKETBASE_SUPERUSER_EMAIL,
  process.env.POCKETBASE_SUPERUSER_PASSWORD,
);

const norm = (s) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const log = (...a) => console.log(APPLY ? "[APPLY]" : "[DRY]", ...a);
const skipped = [];
const skip = (msg) => { skipped.push(msg); console.error("  OMITIDO:", msg); };

async function upload(rel) {
  const file = rel.replace(/\.[^.]+$/, ".jpg");
  if (!APPLY) return `(subiria ${rel})`;
  const bytes = await sharp(readFileSync(join(FOTOS, rel))).jpeg({ quality: 95 }).toBuffer();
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

const allProducts = await pb.collection("products").getFullList({ sort: "name" });
const allVariants = await pb.collection("product_variants").getFullList({ sort: "created" });
const variantsOf = (p) => allVariants.filter((v) => v.product === p.id);
const validPrice = (n) => Number.isFinite(n) && n > 0;

// ---------------- 1. BOLSA DE PALMA BORDADA ----------------
// Cada variante de color "Unica" pasa a "Chica" (670) y se clona una "Grande" (870). Idempotente.
async function bolsaPalma() {
  console.log("\n== BOLSA DE PALMA BORDADA ==");
  const p = allProducts.find((x) => norm(x.name) === BOLSA_PALMA.match);
  if (!p) return skip("producto 'BOLSA DE PALMA BORDADA' no existe");
  const vars = variantsOf(p);
  console.log(`  ${p.id} | ${p.name} | precio producto ${p.price}`);
  for (const v of vars) console.log(`    variante ${v.id} color=${JSON.stringify(v.color)} size=${JSON.stringify(v.size)} price=${v.price}`);
  if (!validPrice(BOLSA_PALMA.prices.chica) || !validPrice(BOLSA_PALMA.prices.grande)) return skip("precios invalidos Chica/Grande");
  for (const color of [...new Set(vars.map((v) => v.color))]) {
    const ofColor = vars.filter((v) => v.color === color);
    const grande = ofColor.find((v) => norm(v.size) === "grande");
    const base = ofColor.find((v) => norm(v.size) === "chica") ?? ofColor.find((v) => norm(v.size) === "unica");
    if (!base) { skip(`${color}: sin variante base (Unica/Chica)`); continue; }
    await update("product_variants", base.id, { size: "Chica", price: BOLSA_PALMA.prices.chica });
    if (grande) {
      if (Number(grande.price) !== BOLSA_PALMA.prices.grande) await update("product_variants", grande.id, { price: BOLSA_PALMA.prices.grande });
      else console.log(`  ${color}: Grande ya existe (${grande.id}), sin cambios`);
      continue;
    }
    const { id, created, updated, collectionId, collectionName, expand, ...rest } = base;
    const data = { ...rest, size: "Grande", price: BOLSA_PALMA.prices.grande };
    log("create product_variants (Grande)", JSON.stringify(data));
    if (APPLY) await pb.collection("product_variants").create(data);
  }
}

// ---------------- 2. JOYERIA TALAVERA: foto de modelo ----------------
async function talavera() {
  console.log("\n== JOYERIA TALAVERA ==");
  for (const color of Object.keys(MODEL_PHOTO)) {
    const pieces = allProducts.filter((x) => norm(x.name).includes("talavera") && norm(x.name).includes(color));
    console.log(`  ${color}: ${pieces.length} piezas -> ${MODEL_PHOTO[color]}`);
    const modelUrl = pieces.length ? await upload(MODEL_PHOTO[color]) : null;
    for (const p of pieces) {
      const vars = variantsOf(p);
      if (!vars.length) { skip(`${p.name}: sin variantes`); continue; }
      for (const v of vars) {
        const own = v.imageUrl || p.images?.[0];
        if (!own) { skip(`${p.name} (variante ${v.id}): sin foto propia (imageUrl vacio, sin imagenes en el producto); no se agrega modelo para no dejarla de portada`); continue; }
        // Foto propia primero (portada de tarjeta), modelo despues.
        await update("product_variants", v.id, { imageUrl: own, images: [own, modelUrl] });
      }
    }
  }
}

// ---------------- 3. ARETE ELEMENTAL (2 modelos) ----------------
// NOTA: las 2 variantes existentes no tienen ningun campo que las distinga (ambas "Unica",
// misma imagen). Se asignan por orden de creacion: 1a = A02 (1 circulo, el producto),
// 2a = A01 (doble circulo). Usar --arete-swap para invertir si no coincide.
async function areteElemental() {
  console.log("\n== ARETE ELEMENTAL ==");
  const p = allProducts.find((x) => norm(x.name).startsWith("arete elemental"));
  if (!p) return skip("producto 'ARETE ELEMENTAL' no existe");
  const vars = variantsOf(p);
  console.log(`  ${p.id} | ${p.name} | precio producto ${p.price} | variantes: ${vars.length}`);
  if (vars.length !== ARETES.length) return skip(`Arete Elemental tiene ${vars.length} variantes, se esperaban ${ARETES.length}`);
  console.warn("  AVISO: asignacion variante->modelo por orden de creacion (sin dato que las distinga). Verificar.");
  const models = ARETE_SWAP ? [...ARETES].reverse() : ARETES;
  for (const [i, v] of vars.entries()) {
    const m = models[i];
    if (!validPrice(m.price)) { skip(`${m.code}: precio invalido`); continue; }
    const description = `${m.desc}\nCódigo: ${m.code}`;
    console.log(`  variante ${v.id} -> ${m.code} | ${m.price}`);
    await update("product_variants", v.id, { description, price: m.price });
  }
}

// Valida que todas las fotos existan antes de aplicar.
function validatePhotos() {
  const rels = Object.values(MODEL_PHOTO);
  const missing = rels.filter((r) => !existsSync(join(FOTOS, r)));
  if (missing.length) {
    console.error(`FALTAN ${missing.length} FOTOS en ${FOTOS}:\n` + missing.map((m) => `  - ${m}`).join("\n"));
    return false;
  }
  console.log(`Fotos OK (${rels.length}) en ${FOTOS}`);
  return true;
}

try {
  if (want("talavera") && !validatePhotos()) { console.error("ABORTADO: no se aplico nada."); process.exit(1); }
  if (want("bolsa")) await bolsaPalma();
  if (want("talavera")) await talavera();
  if (want("arete")) await areteElemental();
  if (skipped.length) console.log(`\nOMITIDOS (${skipped.length}):\n` + skipped.map((s) => `  - ${s}`).join("\n"));
  console.log(APPLY ? "\nListo." : "\nDRY-RUN terminado. Revisar y correr con --apply.");
} catch (e) {
  console.error("ERROR:", e?.response ?? e);
  process.exitCode = 1;
}
