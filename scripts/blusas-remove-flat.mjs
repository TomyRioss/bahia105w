// Cliente: eliminar la foto extra "fondo blanco" (flat) de cada prenda en Blusas.
// images[0] de cada variante/producto es la foto plana fondo blanco (ver lib/product-images.ts).
// Uso:
//   node scripts/blusas-remove-flat.mjs            -> DRY-RUN: solo muestra el plan
//   node scripts/blusas-remove-flat.mjs --apply    -> aplica el cambio
import PocketBase from "pocketbase";

process.loadEnvFile(".env");
const APPLY = process.argv.includes("--apply");
const log = (...a) => console.log(APPLY ? "[APPLY]" : "[DRY]", ...a);

const pb = new PocketBase(process.env.POCKETBASE_URL);
await pb.collection("_superusers").authWithPassword(
  process.env.POCKETBASE_SUPERUSER_EMAIL,
  process.env.POCKETBASE_SUPERUSER_PASSWORD,
);

const cats = await pb.collection("categories").getFullList();
const catId = cats.find((c) => c.slug === "blusas")?.id;
if (!catId) { console.error("No existe categoría 'blusas'"); process.exit(1); }

const products = await pb.collection("products").getFullList({ filter: `category = "${catId}"` });
const variants = await pb.collection("product_variants").getFullList();

for (const p of products) {
  const vs = variants.filter((v) => v.product === p.id);
  // La foto "fondo blanco" de cada variante es exactamente vs[i].images (1 sola img c/u).
  const flatUrls = new Set(vs.flatMap((v) => v.images ?? []));

  const images = p.images ?? [];
  const nextProductImages = images.filter((url) => !flatUrls.has(url));
  if (nextProductImages.length !== images.length) {
    log("product", p.id, p.name, "images:", images, "->", nextProductImages);
    if (APPLY) await pb.collection("products").update(p.id, { images: nextProductImages });
  }

  for (const v of vs) {
    const vImages = v.images ?? [];
    if (vImages.length > 0) {
      log("variant", v.id, v.color, "images:", vImages, "-> []");
      if (APPLY) await pb.collection("product_variants").update(v.id, { images: [] });
    }
  }
}
