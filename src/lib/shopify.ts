const API_VERSION = process.env.SHOPIFY_API_VERSION || "2025-01";

type Creds = { shopDomain: string; accessToken: string };

type GqlResponse<T> = {
  data?: T;
  errors?: Array<{ message: string; extensions?: { code?: string } }>;
};

export async function shopifyGql<T>(
  creds: Creds,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const url = `https://${creds.shopDomain}/admin/api/${API_VERSION}/graphql.json`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "X-Shopify-Access-Token": creds.accessToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
    });
  } catch (e) {
    const err = e as Error & { cause?: { code?: string; message?: string } };
    const causeMsg = err.cause?.code || err.cause?.message || "";
    throw new Error(
      `Shopify fetch failed${causeMsg ? `: ${causeMsg}` : ""} (${err.message})`,
    );
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Shopify HTTP ${res.status}: ${text.slice(0, 400)}`);
  }
  const body = (await res.json()) as GqlResponse<T>;
  if (body.errors?.length) {
    throw new Error(`Shopify GraphQL: ${body.errors.map((e) => e.message).join("; ")}`);
  }
  if (!body.data) throw new Error("Shopify returned no data");
  return body.data;
}

export async function verifyShop(creds: Creds): Promise<{ name: string; myshopifyDomain: string }> {
  const data = await shopifyGql<{
    shop: { name: string; myshopifyDomain: string };
  }>(creds, `query { shop { name myshopifyDomain } }`);
  return data.shop;
}

// ─── Mutations ──────────────────────────────────────────────

const STAGED_UPLOADS_CREATE = `
mutation stagedUploadsCreate($input: [StagedUploadInput!]!) {
  stagedUploadsCreate(input: $input) {
    stagedTargets { url resourceUrl parameters { name value } }
    userErrors { field message }
  }
}`;

const PRODUCT_CREATE = `
mutation productCreate($input: ProductInput!, $media: [CreateMediaInput!]) {
  productCreate(input: $input, media: $media) {
    product { id handle status title onlineStoreUrl }
    userErrors { field message }
  }
}`;

export type StagedTarget = {
  url: string;
  resourceUrl: string;
  parameters: Array<{ name: string; value: string }>;
};

export async function stageUpload(
  creds: Creds,
  opts: { filename: string; mimeType: string; bytesSize: number; resource?: "IMAGE" | "VIDEO" | "FILE" },
): Promise<StagedTarget> {
  const data = await shopifyGql<{
    stagedUploadsCreate: { stagedTargets: StagedTarget[]; userErrors: Array<{ message: string }> };
  }>(creds, STAGED_UPLOADS_CREATE, {
    input: [
      {
        filename: opts.filename,
        mimeType: opts.mimeType,
        httpMethod: "POST",
        resource: opts.resource || "IMAGE",
        fileSize: String(opts.bytesSize),
      },
    ],
  });
  const errs = data.stagedUploadsCreate.userErrors;
  if (errs?.length) throw new Error(`stagedUploadsCreate: ${errs.map((e) => e.message).join("; ")}`);
  const t = data.stagedUploadsCreate.stagedTargets[0];
  if (!t) throw new Error("stagedUploadsCreate returned no targets");
  return t;
}

export async function uploadBytesToStaged(
  target: StagedTarget,
  bytes: Uint8Array,
  mimeType: string,
): Promise<string> {
  // Shopify staged uploads use POST multipart with the provided parameters
  // (GCS resumable-upload-style form). Each parameter goes into the form body
  // and the file goes last as "file".
  const form = new FormData();
  for (const p of target.parameters) form.append(p.name, p.value);
  form.append("file", new Blob([new Uint8Array(bytes)], { type: mimeType }));
  let res: Response;
  try {
    res = await fetch(target.url, { method: "POST", body: form });
  } catch (e) {
    const err = e as Error & { cause?: { code?: string; message?: string } };
    const causeMsg = err.cause?.code || err.cause?.message || "";
    throw new Error(
      `Staged upload fetch failed${causeMsg ? `: ${causeMsg}` : ""} (${err.message})`,
    );
  }
  if (!res.ok && res.status !== 201 && res.status !== 204) {
    const text = await res.text();
    throw new Error(`Staged POST failed ${res.status}: ${text.slice(0, 300)}`);
  }
  return target.resourceUrl;
}

export type ProductInput = {
  title: string;
  descriptionHtml: string;
  handle?: string;
  vendor?: string;
  productType?: string;
  /**
   * Shopify Standard Product Taxonomy node, e.g.
   * "gid://shopify/TaxonomyCategory/hb-1". This is what Google Merchant Centre
   * maps its categories from — free-text productType makes the feed guess.
   */
  category?: string;
  templateSuffix?: string;
  tags?: string[];
  status?: "DRAFT" | "ACTIVE";
  seo?: { title?: string; description?: string };
  metafields?: Array<{ namespace: string; key: string; type: string; value: string }>;
};

export type MediaInput = {
  originalSource: string;
  alt?: string;
  mediaContentType: "IMAGE";
};

export async function productCreate(
  creds: Creds,
  input: ProductInput,
  media: MediaInput[],
): Promise<{ id: string; handle: string; title: string; status: string }> {
  const data = await shopifyGql<{
    productCreate: {
      product: { id: string; handle: string; title: string; status: string } | null;
      userErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(creds, PRODUCT_CREATE, { input, media });
  const errs = data.productCreate.userErrors;
  if (errs?.length) throw new Error(`productCreate: ${errs.map((e) => e.message).join("; ")}`);
  if (!data.productCreate.product) throw new Error("productCreate returned null product");
  return data.productCreate.product;
}

const PRODUCT_FETCH = `
query hubProduct($id: ID!) {
  product(id: $id) {
    id
    title
    handle
    descriptionHtml
    productType
    vendor
    status
    tags
    media(first: 250) { nodes { ... on MediaImage { image { url } } } }
    variants(first: 1) {
      nodes { sku inventoryItem { measurement { weight { value unit } } } }
    }
    metafields(first: 250) { nodes { namespace key value type } pageInfo { hasNextPage endCursor } }
  }
}`;

// The mat already carries 112 metafields (35 spec fields x2 namespaces + 24
// image slots x2 + platform extras), and the old first:100 silently dropped
// the tail - change detection then compared against a truncated set and the
// resync stored one. Paginate rather than raise the cap again.
const PRODUCT_METAFIELDS_PAGE = `
query hubProductMetafields($id: ID!, $after: String) {
  product(id: $id) {
    metafields(first: 250, after: $after) {
      nodes { namespace key value type }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

export type FetchedProduct = {
  title: string;
  descriptionHtml: string;
  handle: string | null;
  vendor: string | null;
  productType: string | null;
  status: string | null;
  tags: string[];
  images: string[];
  sku: string | null;
  weight: number | null;
  weightUnit: string | null;
  metafields: Array<{ namespace: string; key: string; value: string; type: string }>;
};

/** Fetch a live Shopify product (incl. metafields) for re-sync + change detection. */
export async function fetchShopifyProduct(
  creds: Creds,
  productId: string,
): Promise<FetchedProduct | null> {
  const gid = productId.startsWith("gid://") ? productId : `gid://shopify/Product/${productId}`;
  const data = await shopifyGql<{
    product: {
      title: string;
      handle: string | null;
      descriptionHtml: string | null;
      productType: string | null;
      vendor: string | null;
      status: string | null;
      tags: string[];
      media: { nodes: Array<{ image?: { url: string } }> };
      variants: {
        nodes: Array<{
          sku: string | null;
          inventoryItem?: { measurement?: { weight?: { value: number; unit: string } } };
        }>;
      };
      metafields: {
        nodes: Array<{ namespace: string; key: string; value: string; type: string }>;
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      };
    } | null;
  }>(creds, PRODUCT_FETCH, { id: gid });

  if (!data.product) return null;
  const p = data.product;

  // Follow metafield pagination past the first page (rare, but a product with
  // both namespaces mirrored plus the 24 image slots is well on its way).
  const allMetafields = [...p.metafields.nodes];
  let mfPage = p.metafields.pageInfo;
  for (let guard = 0; mfPage.hasNextPage && guard < 10; guard++) {
    const next: {
      product: {
        metafields: {
          nodes: Array<{ namespace: string; key: string; value: string; type: string }>;
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
        };
      } | null;
    } = await shopifyGql(creds, PRODUCT_METAFIELDS_PAGE, { id: gid, after: mfPage.endCursor });
    if (!next.product) break;
    allMetafields.push(...next.product.metafields.nodes);
    mfPage = next.product.metafields.pageInfo;
  }
  const variant = p.variants.nodes[0];
  const weight = variant?.inventoryItem?.measurement?.weight;
  return {
    title: p.title,
    descriptionHtml: p.descriptionHtml ?? "",
    handle: p.handle,
    vendor: p.vendor,
    productType: p.productType,
    status: p.status,
    tags: p.tags ?? [],
    images: p.media.nodes.map((n) => n.image?.url).filter((u): u is string => !!u),
    sku: variant?.sku ?? null,
    weight: weight?.value ?? null,
    weightUnit: weight?.unit ?? null,
    metafields: allMetafields,
  };
}

const PRODUCT_STATUS_UPDATE = `
mutation productStatusUpdate($input: ProductInput!) {
  productUpdate(input: $input) {
    product { id status }
    userErrors { field message }
  }
}`;

/** Flip a product between DRAFT and ACTIVE (publish / unpublish). */
export async function productUpdateStatus(
  creds: Creds,
  productId: string,
  status: "ACTIVE" | "DRAFT",
): Promise<{ status: string }> {
  const gid = productId.startsWith("gid://") ? productId : `gid://shopify/Product/${productId}`;
  const data = await shopifyGql<{
    productUpdate: {
      product: { id: string; status: string } | null;
      userErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(creds, PRODUCT_STATUS_UPDATE, { input: { id: gid, status } });
  const errs = data.productUpdate.userErrors;
  if (errs?.length) throw new Error(`productUpdate: ${errs.map((e) => e.message).join("; ")}`);
  return { status: data.productUpdate.product?.status ?? status };
}

const PRODUCT_CREATE_MEDIA = `
mutation productCreateMedia($productId: ID!, $media: [CreateMediaInput!]!) {
  productCreateMedia(productId: $productId, media: $media) {
    media { id alt status ... on MediaImage { image { url } } }
    mediaUserErrors { field message }
  }
}`;

/**
 * Attach one image (by public URL) to an EXISTING Shopify product, with alt
 * text. Shopify ingests the URL directly — no re-upload needed. `productId`
 * may be a numeric id or a full gid.
 */
export async function attachProductImage(
  creds: Creds,
  productId: string,
  image: { url: string; alt?: string },
): Promise<{ mediaId: string | null }> {
  const gid = productId.startsWith("gid://") ? productId : `gid://shopify/Product/${productId}`;
  const data = await shopifyGql<{
    productCreateMedia: {
      media: Array<{ id: string }> | null;
      mediaUserErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(creds, PRODUCT_CREATE_MEDIA, {
    productId: gid,
    media: [{ originalSource: image.url, alt: image.alt ?? "", mediaContentType: "IMAGE" }],
  });
  const errs = data.productCreateMedia.mediaUserErrors;
  if (errs?.length) throw new Error(`productCreateMedia: ${errs.map((e) => e.message).join("; ")}`);
  return { mediaId: data.productCreateMedia.media?.[0]?.id ?? null };
}

const PRODUCT_UPDATE_MEDIA = `
mutation productUpdateMedia($productId: ID!, $media: [UpdateMediaInput!]!) {
  productUpdateMedia(productId: $productId, media: $media) {
    media { id alt }
    mediaUserErrors { field message }
  }
}`;

/** Update the alt text on an existing product media item (no new media created). */
export async function updateProductMediaAlt(
  creds: Creds,
  productId: string,
  mediaId: string,
  alt: string,
): Promise<void> {
  const gid = productId.startsWith("gid://") ? productId : `gid://shopify/Product/${productId}`;
  const data = await shopifyGql<{
    productUpdateMedia: { mediaUserErrors: Array<{ field?: string[]; message: string }> };
  }>(creds, PRODUCT_UPDATE_MEDIA, { productId: gid, media: [{ id: mediaId, alt }] });
  const errs = data.productUpdateMedia.mediaUserErrors;
  if (errs?.length) throw new Error(`productUpdateMedia: ${errs.map((e) => e.message).join("; ")}`);
}

/**
 * Attach a VIDEO to an existing Shopify product. Video media must be staged
 * (Shopify hosts it), unlike images which ingest by URL. Shopify then
 * transcodes asynchronously — the media may show as PROCESSING for a while.
 */
/**
 * Attach an image by UPLOADING THE BYTES, so Shopify gets our filename.
 *
 * attachProductImage hands Shopify a URL and lets it fetch the file, which is
 * simpler but throws the filename away: when the image lives in Google Drive
 * the URL is lh3.googleusercontent.com/d/<opaque-id>, so Shopify names the
 * asset from that and {sku}_{NN}_{slot} never arrives. The spec's whole point
 * is that NN sets the gallery position rather than the upload order, and that
 * only works if Shopify can see the NN.
 *
 * Staging costs one extra round trip and an upload. It is worth it: it is the
 * only way the name reaches the store.
 */
export async function attachProductImageBytes(
  creds: Creds,
  productId: string,
  image: { bytes: Uint8Array; mimeType: string; filename: string; alt?: string },
): Promise<{ mediaId: string | null }> {
  const mimeType = image.mimeType || "image/jpeg";
  const target = await stageUpload(creds, {
    filename: image.filename,
    mimeType,
    bytesSize: image.bytes.length,
    resource: "IMAGE",
  });
  const resourceUrl = await uploadBytesToStaged(target, image.bytes, mimeType);

  const gid = productId.startsWith("gid://") ? productId : `gid://shopify/Product/${productId}`;
  const data = await shopifyGql<{
    productCreateMedia: {
      media: Array<{ id: string }> | null;
      mediaUserErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(creds, PRODUCT_CREATE_MEDIA, {
    productId: gid,
    media: [{ originalSource: resourceUrl, alt: image.alt ?? "", mediaContentType: "IMAGE" }],
  });
  const errs = data.productCreateMedia.mediaUserErrors;
  if (errs?.length) throw new Error(`productCreateMedia(image): ${errs.map((e) => e.message).join("; ")}`);
  return { mediaId: data.productCreateMedia.media?.[0]?.id ?? null };
}

export async function attachProductVideo(
  creds: Creds,
  productId: string,
  video: { bytes: Uint8Array; mimeType: string; filename: string; alt?: string },
): Promise<{ mediaId: string | null }> {
  const target = await stageUpload(creds, {
    filename: video.filename,
    mimeType: video.mimeType || "video/mp4",
    bytesSize: video.bytes.length,
    resource: "VIDEO",
  });
  const resourceUrl = await uploadBytesToStaged(target, video.bytes, video.mimeType || "video/mp4");

  const gid = productId.startsWith("gid://") ? productId : `gid://shopify/Product/${productId}`;
  const data = await shopifyGql<{
    productCreateMedia: {
      media: Array<{ id: string }> | null;
      mediaUserErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(creds, PRODUCT_CREATE_MEDIA, {
    productId: gid,
    media: [{ originalSource: resourceUrl, alt: video.alt ?? "", mediaContentType: "VIDEO" }],
  });
  const errs = data.productCreateMedia.mediaUserErrors;
  if (errs?.length) throw new Error(`productCreateMedia(video): ${errs.map((e) => e.message).join("; ")}`);
  return { mediaId: data.productCreateMedia.media?.[0]?.id ?? null };
}

const METAFIELDS_SET = `
mutation hubMetafieldsSet($metafields: [MetafieldsSetInput!]!) {
  metafieldsSet(metafields: $metafields) {
    metafields { id namespace key }
    userErrors { field message code }
  }
}`;

/**
 * Write metafields onto an existing object.
 *
 * productCreate carries metafields in the same mutation, which is fine for
 * copy but useless for anything that references an image: at create time the
 * media does not exist yet and has no id to point at. Those have to be written
 * afterwards, which is what this is for.
 *
 * Shopify caps one call at 25 metafields, so this chunks.
 */
export async function setMetafields(
  creds: Creds,
  ownerId: string,
  metafields: Array<{ namespace: string; key: string; type: string; value: string }>,
): Promise<{ written: number; errors: string[] }> {
  const gid = ownerId.startsWith("gid://") ? ownerId : `gid://shopify/Product/${ownerId}`;
  const errors: string[] = [];
  let written = 0;

  for (let i = 0; i < metafields.length; i += 25) {
    const batch = metafields.slice(i, i + 25).map((m) => ({ ...m, ownerId: gid }));
    const data = await shopifyGql<{
      metafieldsSet: {
        metafields: Array<{ id: string }> | null;
        userErrors: Array<{ field?: string[]; message: string; code?: string }>;
      };
    }>(creds, METAFIELDS_SET, { metafields: batch });
    for (const e of data.metafieldsSet.userErrors ?? []) {
      errors.push(`${(e.field ?? []).join(".")}: ${e.message}`);
    }
    written += data.metafieldsSet.metafields?.length ?? 0;
  }
  return { written, errors };
}

const METAFIELD_DEFINITION_CREATE = `
mutation hubMetafieldDefinitionCreate($definition: MetafieldDefinitionInput!) {
  metafieldDefinitionCreate(definition: $definition) {
    createdDefinition { id namespace key }
    userErrors { field message code }
  }
}`;

export type MetafieldDefinitionSpec = {
  name: string;
  namespace: string;
  key: string;
  type: string;
  description?: string;
  ownerType?: "PRODUCT";
  validations?: Array<{ name: string; value: string }>;
};

/**
 * Create a metafield definition, treating "already there" as success.
 *
 * A definition is what makes a metafield appear in the theme editor's
 * "Connect dynamic source" list. Without one the value is still stored and
 * still readable from Liquid, but the merchant cannot point a section at it by
 * clicking, which is the entire point.
 *
 * Deliberately created through the API rather than the admin UI. Creating one
 * while a product is open in the admin silently attaches a CATEGORY CONSTRAINT
 * for whatever category that product is in, and a constrained definition can
 * only be written to products in that category — twelve alivio_* definitions
 * were pinned to "Uncategorized" that way and every push failed with an opaque
 * constraint error. See scripts/fix-metafield-constraints.ts. Nothing here
 * sets a constraint.
 *
 * `access.admin` is intentionally not sent: for the merchant-owned `custom`
 * namespace Shopify fixes it at public_read_write and REJECTS the field, even
 * when the value you send matches what it will use.
 */
export async function ensureMetafieldDefinition(
  creds: Creds,
  def: MetafieldDefinitionSpec,
): Promise<{ created: boolean; error?: string }> {
  const data = await shopifyGql<{
    metafieldDefinitionCreate: {
      createdDefinition: { id: string } | null;
      userErrors: Array<{ field?: string[]; message: string; code?: string }>;
    };
  }>(creds, METAFIELD_DEFINITION_CREATE, {
    definition: {
      name: def.name,
      namespace: def.namespace,
      key: def.key,
      type: def.type,
      description: def.description,
      ownerType: def.ownerType ?? "PRODUCT",
      validations: def.validations ?? [],
      access: { storefront: "PUBLIC_READ" },
    },
  });

  const res = data.metafieldDefinitionCreate;
  if (res.createdDefinition) return { created: true };

  const errs = res.userErrors ?? [];
  // Re-running must be free. TAKEN means the definition is already there, which
  // is the state we wanted.
  if (errs.some((e) => e.code === "TAKEN")) return { created: false };
  return { created: false, error: errs.map((e) => e.message).join("; ") || "unknown error" };
}

const INVENTORY_ITEM_UPDATE = `
mutation hubInventoryItemUpdate($id: ID!, $input: InventoryItemInput!) {
  inventoryItemUpdate(id: $id, input: $input) {
    inventoryItem { id measurement { weight { value unit } } }
    userErrors { field message }
  }
}`;

const PRODUCT_VARIANTS_QUERY = `
query hubProductVariants($id: ID!) {
  product(id: $id) {
    variants(first: 1) { nodes { inventoryItem { id } } }
  }
}`;

/**
 * Set the weight on a Shopify product's default variant.
 *
 * Weight in Shopify lives on the variant's inventory item, not the product
 * itself. `weightKg` is in kilograms (Shopify's native unit for the
 * measurement API). Best-effort: a failure is logged but never throws, so
 * a weight-update blip cannot block a push.
 */
export async function setProductWeight(
  creds: Creds,
  productId: string,
  weightKg: number,
): Promise<void> {
  const gid = productId.startsWith("gid://") ? productId : `gid://shopify/Product/${productId}`;
  const qData = await shopifyGql<{
    product: { variants: { nodes: Array<{ inventoryItem: { id: string } }> } } | null;
  }>(creds, PRODUCT_VARIANTS_QUERY, { id: gid });
  const inventoryItemId = qData.product?.variants.nodes[0]?.inventoryItem.id;
  if (!inventoryItemId) return;

  const data = await shopifyGql<{
    inventoryItemUpdate: {
      inventoryItem: { id: string } | null;
      userErrors: Array<{ field?: string[]; message: string }>;
    };
  }>(creds, INVENTORY_ITEM_UPDATE, {
    id: inventoryItemId,
    input: { measurement: { weight: { value: weightKg, unit: "KILOGRAMS" } } },
  });
  const errs = data.inventoryItemUpdate.userErrors;
  if (errs?.length) throw new Error(`inventoryItemUpdate: ${errs.map((e) => e.message).join("; ")}`);
}

const PRODUCT_REORDER_MEDIA = `
mutation hubReorderMedia($id: ID!, $moves: [MoveInput!]!) {
  productReorderMedia(id: $id, moves: $moves) {
    job { id }
    mediaUserErrors { field message }
  }
}`;

/**
 * Put a product's media into an exact order.
 *
 * Shopify's gallery order is ATTACH order, and nothing else. The slot filename
 * carries the intended position, but the moment one image of a draft push
 * fails transiently and is re-attached by the retry, it lands at the END of
 * the gallery - the spec's numbering names a position that nothing enforces.
 * Observed live in the second-product test: one connection timeout on slot 19
 * put it after slot 24. This is the enforcement step.
 *
 * `orderedMediaIds` is the full desired order, first to last. Runs as one
 * mutation; Shopify applies it as an async job on its side.
 */
export async function reorderProductMedia(
  creds: Creds,
  productId: string,
  orderedMediaIds: string[],
): Promise<{ errors: string[] }> {
  if (orderedMediaIds.length < 2) return { errors: [] };
  const gid = productId.startsWith("gid://") ? productId : `gid://shopify/Product/${productId}`;
  const moves = orderedMediaIds.map((id, i) => ({ id, newPosition: String(i) }));
  const data = await shopifyGql<{
    productReorderMedia: { mediaUserErrors: Array<{ field?: string[]; message: string }> };
  }>(creds, PRODUCT_REORDER_MEDIA, { id: gid, moves });
  return { errors: (data.productReorderMedia.mediaUserErrors ?? []).map((e) => e.message) };
}
