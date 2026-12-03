// Correcciones del cliente (ROPA): chamarra geométrica, pantalones, blusas, vestidos.
// Fuente de nombres/precios: Excel del cliente "PAGINA WEB-1 (1).xlsx" (hoja ROPA; contenido idéntico a "PAGINA WEB-1.xlsx").
// Fuente de fotos: carpeta Archivo/ (Downloads) entregada por el cliente.
//
// Uso (desde la raíz del repo, .env con POCKETBASE_URL y credenciales superuser):
//   node scripts/ropa-corrections.mjs                      -> DRY-RUN: solo lee y muestra el plan
//   node scripts/ropa-corrections.mjs --apply              -> aplica chamarra + pantalones + vestidos
//   node scripts/ropa-corrections.mjs --apply --delete-blusa=<id>[,<id>]  -> además borra esas blusas
//   ARCHIVO_DIR="C:/ruta/Archivo" para cambiar la carpeta de fotos.
// Ejecutar --apply UNA sola vez (cada corrida sube las fotos de nuevo a `media`).
import { readFileSync, existsSync } from "node:fs";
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
const KEEP_BLUSAS = new Set(["qiwo2ofx41zkkm3" /* BLUSA BETAZA */, "6pr81knogb8e3u4" /* BLUSA TELAR */]);
async function blusas() {
  console.log("\n== BLUSAS ==");
  const list = inCat("blusas");
  for (const p of list) {
    const keep = KEEP_BLUSAS.has(p.id);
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
    console.log(`    variantes existentes: ${vars.map((v) => `${v.id}[color=${JSON.stringify(v.color)} size=${v.size} stock=${v.stock} price=${v.price}]`).join(" ; ") || "(ninguna)"} | precio producto: ${p.price}`);
    const urls = [];
    for (const c of def.colors) urls.push({ ...c, modelUrl: await upload(c.model), whiteUrl: await upload(c.white) });
    // Galería del producto: modelo + 1 sola foto fondo blanco.
    await update("products", p.id, { images: [urls[0].modelUrl, urls[0].whiteUrl] });
    // Variantes existentes pueden tener color simple ("ocre") o combinado ("OCRE, AZUL" por talla).
    const parts = (v) => norm(v.color).split(",").map((x) => x.trim()).filter(Boolean);
    const consumed = new Set();
    for (const c of urls) {
      if (!c.color) continue;
      const simple = vars.filter((v) => !consumed.has(v.id) && c.alias.includes(norm(v.color)));
      const combined = simple.length ? [] : vars.filter((v) => !consumed.has(v.id) && parts(v).length > 1 && parts(v).some((x) => c.alias.includes(x)));
      const reuse = simple.length ? simple : combined;
      if (reuse.length) {
        for (const v of reuse) {
          consumed.add(v.id);
          await update("product_variants", v.id, { color: c.color, imageUrl: c.modelUrl, images: [c.whiteUrl] });
        }
        continue;
      }
      // Sin variante reutilizable: clonar una por talla desde las existentes (precio nunca 0).
      const sizes = new Map();
      for (const v of vars) if (!sizes.has(v.size)) sizes.set(v.size, v);
      if (!sizes.size) { console.error("  Sin variante base para clonar:", p.name); continue; }
      for (const base of sizes.values()) {
        const price = base.price || p.price;
        if (!price) { console.error("  Sin precio para variante nueva, se omite:", p.name, c.color, base.size); continue; }
        const data = { product: p.id, color: c.color, size: base.size, stock: base.stock, price, imageUrl: c.modelUrl, images: [c.whiteUrl] };
        log("create variant", JSON.stringify(data));
        if (APPLY) await pb.collection("product_variants").create(data);
      }
    }
    if (!def.colors[0].color) {
      for (const v of vars) await update("product_variants", v.id, { imageUrl: urls[0].modelUrl, images: [urls[0].whiteUrl] });
    }
  }
}

// ---------------- 3b. HUIPIL OAXACA CORTO: unificar lila + naranja (mismo corte, 2 colores) ----------------
const M = "http://153.75.247.241:8091/api/files/media/";
const HUIPIL = {
  keep: "i51ft1b5evxw22e", // HUIPIL OAXACA CORTO (Excel: 3770)
  orangeProduct: "vbmqha5ywfu8cld", // "Huipil Oaxaca Corto Naranja": su variante se mueve al producto principal
  dupLila: "jjxcppk4turzupr", // "Huipil lila bordado con estrellas" (15000): duplicado del lila
  lilaModel: M + "eadrj2u1g8rrtjd/huipil_oaxaca_corto_f7kpix4rak.jpg",
  lilaFlat: M + "4hzbxx5ip1o3tt0/huipil_oaxaca_1_corto_0i1irukcqf.jpg",
  lilaDetail: M + "07jurxzstrgtumc/hupil_oaxaca_corto_2_6rx372mynb.JPG",
  orangeModel: M + "hcjbbxayj5hf2i6/huipil_oaxaca_1_corto_naranja_wg7542szxu.jpg",
  orangeFlat: M + "dzp46wgj1qw0r2f/hupil_oaxaca_corto3_kybji9p9r8.jpg",
  orangeDetail: M + "oqdtnoen3snfy6j/huipil_oaxaca_corto2_cxyqbteao4.jpg",
};
const removed = new Set(); // ids borrados en esta corrida (para no marcar conflictos falsos)
async function huipilCorto() {
  console.log("\n== HUIPIL OAXACA CORTO (unificar) ==");
  const h = HUIPIL;
  const main = allProducts.find((x) => x.id === h.keep);
  const orange = allProducts.find((x) => x.id === h.orangeProduct);
  const dup = allProducts.find((x) => x.id === h.dupLila);
  if (!main) { console.log("  producto principal no existe, se omite"); return; }
  const mainVars = variantsOf(main);
  const lilaVar = mainVars.find((v) => !norm(v.color) || norm(v.color) === "1 lienzo" || norm(v.color) === "lila");
  if (lilaVar) await update("product_variants", lilaVar.id, { color: "Lila", imageUrl: h.lilaModel, images: [h.lilaFlat, h.lilaDetail] });
  if (orange) {
    for (const v of variantsOf(orange)) await update("product_variants", v.id, { product: main.id, color: "Naranja", imageUrl: h.orangeModel, images: [h.orangeFlat, h.orangeDetail] });
  }
  await update("products", main.id, { images: [h.lilaModel, h.orangeModel, h.lilaFlat, h.orangeFlat, h.lilaDetail, h.orangeDetail] });
  for (const p of [orange, dup]) {
    if (!p) continue;
    // la variante del naranja ya se movió (en APPLY); solo se borran las que sigan colgando del producto
    const rest = orange && p.id === orange.id ? [] : variantsOf(p);
    for (const v of rest) { log("delete variant", v.id); if (APPLY) await pb.collection("product_variants").delete(v.id); }
    log("delete product", p.id, p.name);
    if (APPLY) await pb.collection("products").delete(p.id);
    removed.add(p.id);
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
  const plan = [];
  for (const p of inCat("vestidos", "huipiles").filter((x) => !removed.has(x.id))) {
    const forced = FORCED[norm(p.name)];
    // Prioridad: forzado > nombre exacto del Excel > match difuso por tokens.
    let hits = forced ? EXCEL_VESTIDOS.filter(([n]) => n === forced) : EXCEL_VESTIDOS.filter(([n]) => norm(n) === norm(p.name));
    if (!hits.length) {
      hits = EXCEL_VESTIDOS.filter(([n]) => {
        const a = keyTokens(n), b = keyTokens(p.name);
        return a.length && b.length && (a.every((t) => b.includes(t)) || b.every((t) => a.includes(t)));
      });
    }
    if (hits.length !== 1) {
      console.log(`SIN MATCH EXCEL (${hits.length}) ${p.id} | ${p.name} | precio ${p.price}${p.price === 15000 ? "  <-- 15000 inexistente" : ""}`);
      continue;
    }
    const [name, price] = hits[0];
    if (p.name === name && p.price === price) { console.log(`OK ${p.name} ${price}`); continue; }
    plan.push({ p, name, price, slug: slugify(name) });
  }
  // Colisiones: mismo slug/nombre destino entre items del plan, o con otro producto fuera del plan.
  const planIds = new Set(plan.map((x) => x.p.id));
  const others = allProducts.filter((x) => !planIds.has(x.id) && !removed.has(x.id));
  for (const it of plan) {
    const dupPlan = plan.filter((o) => o.p.id !== it.p.id && (o.slug === it.slug || norm(o.name) === norm(it.name)));
    const dupOther = others.filter((o) => o.id !== it.p.id && (o.slug === it.slug || norm(o.name) === norm(it.name)));
    if (dupPlan.length || dupOther.length) {
      const who = [...dupPlan.map((o) => o.p), ...dupOther].map((o) => `${o.id} (${o.name})`).join(", ");
      console.log(`CONFLICTO ${it.p.id} | ${it.p.name} (${it.p.price}) -> ${it.name} (${it.price}) colisiona con: ${who}. SE OMITE, decidir manualmente.`);
      continue;
    }
    console.log(`CORREGIR ${it.p.name} (${it.p.price}) -> ${it.name} (${it.price})`);
    await update("products", it.p.id, { name: it.name, slug: it.slug, price: it.price });
  }
}

// Valida que todas las fotos existan antes de aplicar.
function validatePhotos() {
  const rels = ["CHAMARRAS/AE06CDBC-ED6A-499F-B81F-50B2598A82A9.png", "CHAMARRAS/AC4ABA24-BBFC-4EA4-B05D-FEC64C0E8A10.jpeg", "CHAMARRAS/CHAMARRA MEZCLILLA FIGURAS GEOMETRICAS.jpeg"];
  for (const d of Object.values(PANT)) for (const c of d.colors) rels.push(c.model, c.white);
  const missing = rels.filter((r) => !existsSync(join(ARCHIVO, r)));
  if (missing.length) {
    console.error(`FALTAN ${missing.length} FOTOS en ${ARCHIVO}:\n` + missing.map((m) => `  - ${m}`).join("\n"));
    return false;
  }
  console.log(`Fotos OK (${rels.length}) en ${ARCHIVO}`);
  return true;
}

try {
  if (!validatePhotos() && APPLY) { console.error("ABORTADO: no se aplicó nada."); process.exit(1); }
  await blusas();
  await chamarra();
  await pantalones();
  await huipilCorto();
  await vestidos();
  console.log(APPLY ? "\nListo." : "\nDRY-RUN terminado. Revisar y correr con --apply.");
} catch (e) {
  console.error("ERROR:", e?.response ?? e);
  process.exitCode = 1;
}
