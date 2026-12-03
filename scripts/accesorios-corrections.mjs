// Correcciones del cliente (ACCESORIOS).
// Fuente de datos: Excel del cliente "PAGINA WEB-1 (1).xlsx" (hojas BOLSAS y JOYERIA).
// Fuente de fotos: Archivo/ACCESORIOS (Downloads) entregada por el cliente.
//
// Uso (desde la raiz del repo, .env con POCKETBASE_URL y credenciales superuser):
//   node scripts/accesorios-corrections.mjs                -> DRY-RUN: solo lee y muestra el plan
//   node scripts/accesorios-corrections.mjs --apply        -> escribe en PocketBase
//   --only=bolsa|talavera|arete  corre solo ese paso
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
const ARCHIVO = process.env.ARCHIVO_DIR ?? join(process.env.USERPROFILE ?? "", "Downloads", "Archivo");
const FOTOS = join(ARCHIVO, "ACCESORIOS");

// ---------------- Datos del Excel (verbatim) ----------------
// BOLSAS: BOLSA DE PALMA BORDADA -> CHICA 670, GRANDE 870.
const BOLSA_PALMA = { match: "bolsa de palma bordada", prices: { chica: 670, grande: 870 } };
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
    // Idempotente: reutiliza la foto de modelo si ya esta en `media`; si no, la sube (una sola vez por color).
    let modelUrl = null;
    if (pieces.length) {
      const stem = MODEL_PHOTO[color].replace(/\.[^.]+$/, "").replace(/\s+/g, "_").toLowerCase();
      const found = await pb.collection("media").getFullList({ filter: `file ~ "${stem}"` });
      modelUrl = found.length ? pb.files.getURL(found[0], found[0].file) : await upload(MODEL_PHOTO[color]);
    }
    for (const p of pieces) {
      const vars = variantsOf(p);
      if (!vars.length) { skip(`${p.name}: sin variantes`); continue; }
      for (const v of vars) {
        const own = v.imageUrl || p.images?.[0];
        if (!own) { skip(`${p.name} (variante ${v.id}): sin foto propia (imageUrl vacio, sin imagenes en el producto); no se agrega modelo para no dejarla de portada`); continue; }
        // Foto propia primero (portada de tarjeta), modelo despues.
        const rest = (v.images ?? []).filter((u) => u !== own && u !== modelUrl);
        const images = [own, modelUrl, ...rest];
        if (JSON.stringify(images) === JSON.stringify(v.images ?? [])) { console.log(`  ${p.name}: ya tiene la foto de modelo, sin cambios`); continue; }
        await update("product_variants", v.id, { imageUrl: own, images });
      }
    }
  }
}

// ---------------- 3. ARETE ELEMENTAL (2 productos separados) ----------------
// Excel JOYERIA, verbatim. Cada modelo = 1 producto con 1 sola variante y solo sus fotos.
// Fotos reutilizadas de `media` si ya existen (clasificadas por nombre de archivo); si no, se suben.
// Idempotente: busca por slug; solo crea/borra lo que falta.
const ARETE_MODELS = [
  { name: "ARETE ELEMENTAL (LVTE A02)", slug: "arete-elemental-lvte-a02", price: 1276,
    desc: "ARETE DE 1 SOLO CIRCULO GRANDE CON TIRA DE PIEL Y DETALLE DE ORO EN EL BROCHE",
    photos: [{ rel: "ARETE ELEMENTAL.JPG", re: /arete_elemental_[a-z0-9]{10}\.jpg$/i }] },
  { name: "ARETE ELEMENTAL (LVTE A01)", slug: "arete-elemental-lvte-a01", price: 1044,
    desc: "ARETE DE DOCLE CIRCULO DE TALAVERA CHICO,UNIDO POR UNA TIRA DE PIEL.",
    photos: [
      { rel: "ARETE ELEMENTAL 2 CIRCULOS.JPG", re: /arete_elemental_2_circulos_[a-z0-9]{10}\.jpg$/i },
      { rel: "ARETE ELEMENTAL 2 CIRCULOS1.JPG", re: /arete_elemental_2_circulos1_[a-z0-9]{10}\.jpg$/i },
    ] },
];

async function areteElemental() {
  console.log("\n== ARETE ELEMENTAL ==");
  const [m02, m01] = ARETE_MODELS;
  const p02 = allProducts.find((x) => x.slug === m02.slug);
  if (!p02) return skip(`producto ${m02.slug} no existe`);
  const p01 = allProducts.find((x) => x.slug === m01.slug);
  // Pool de URLs ya existentes (productos y variantes de ambos modelos).
  const pool = [...new Set([p02, p01].filter(Boolean).flatMap((p) => [...(p.images ?? []), ...variantsOf(p).flatMap((v) => [v.imageUrl, ...(v.images ?? [])])]).filter(Boolean))];
  const urlOf = async (ph) => {
    const found = pool.find((u) => ph.re.test(u));
    if (found) { console.log(`  foto ${ph.rel}: reutiliza ${found}`); return found; }
    console.log(`  foto ${ph.rel}: no existe en media -> subir`);
    return upload(ph.rel);
  };
  for (const m of ARETE_MODELS) if (!validPrice(m.price)) return skip(`${m.name}: precio invalido`);
  for (const m of ARETE_MODELS) for (const ph of m.photos) if (!existsSync(join(FOTOS, ph.rel))) return skip(`falta foto ${ph.rel}`);

  async function ensure(m, product) {
    const images = [];
    for (const ph of m.photos) images.push(await urlOf(ph));
    const pData = { name: m.name, price: m.price, description: m.desc, images };
    let id = product?.id;
    if (!product) {
      const data = { ...pData, slug: m.slug, category: p02.category, shippingPrice: p02.shippingPrice ?? 0 };
      log("create products", JSON.stringify(data));
      if (APPLY) id = (await pb.collection("products").create(data)).id;
    } else {
      await update("products", product.id, pData);
    }
    const vars = product ? variantsOf(product) : [];
    const vData = { description: m.desc, price: m.price, imageUrl: images[0], images };
    if (vars.length) {
      await update("product_variants", vars[0].id, vData);
      return { id, keep: vars[0], extra: vars.slice(1) };
    }
    const { id: _i, created, updated, collectionId, collectionName, expand, ...base } = variantsOf(p02)[0] ?? {};
    const data = { ...base, ...vData, product: id, size: "Única", stock: base.stock ?? 1000 };
    log("create product_variants", JSON.stringify(data));
    if (APPLY) await pb.collection("product_variants").create(data);
    return { id, extra: [] };
  }

  await ensure(m01, p01);          // 1) A01 primero (doble circulo)
  const r = await ensure(m02, p02); // 2) A02 (un circulo)
  for (const v of r.extra) {        // 3) borrar variantes sobrantes de A02
    log("delete product_variants", v.id);
    if (APPLY) await pb.collection("product_variants").delete(v.id);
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
