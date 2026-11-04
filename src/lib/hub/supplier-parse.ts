/**
 * Parse structured facts out of scraped supplier content.
 *
 * 1688 renders its spec + dimension tables into the Apify markdown, e.g.:
 *
 *   | 品牌 | 无 | 电源方式 | 电池 |
 *   | 功能 | 手持线控 | 货号 | 101C |
 *   ### 商品件重尺
 *   | 颜色 | 长(cm) | 宽(cm) | 高(cm) | 体积(cm³) | 重量(g) |
 *   | 白色 | 11 | 7 | 3 | 231 | 1000 |
 *
 * We pull the dimensions (the client requires 1688 as authoritative for these)
 * and the key attributes (article no, brand, material, cert, colour).
 */

export type SupplierDimensions = {
  length_cm?: number;
  width_cm?: number;
  height_cm?: number;
  volume_cm3?: number;
  weight_g?: number;
  summary?: string;
  /**
   * What the numbers measure. "package" = the shipping box (1688's 长/宽/高/体积/重量
   * logistics table, Amazon "Package Dimensions"), which is NOT the product: a
   * vacuum-packed pillow ships in a box a fraction of its size. Setup flags it so
   * a person confirms the real size before anything is drawn at that scale.
   */
  basis?: "product" | "package";
};

const num = (s?: string): number | undefined => {
  const m = (s ?? "").replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : undefined;
};

// 1688 attribute-key (Chinese) → normalized english key.
const KEY_MAP: Record<string, string> = {
  货号: "article_no",
  品牌: "brand",
  颜色: "colour",
  功能: "function",
  证书类型: "certificate",
  材质: "material",
  型号: "model",
  产地: "origin",
  电源方式: "power_source",
  控制方式: "control",
  上市时间: "year",
  外壳工艺: "shell",
  适用: "usage",
  规格: "spec",
  // Reference 1688_* fields (1688 = primary source for physical facts).
  净重: "net_weight",
  毛重: "gross_weight",
  包装清单: "whats_included",
  包装配置: "whats_included",
  配件: "whats_included",
  注意事项: "warnings",
  警告: "warnings",
  保养方式: "care_instructions",
  清洗方式: "care_instructions",
  洗涤说明: "care_instructions",
  电池容量: "battery_capacity",
  电池: "battery",
  功率: "power",
};

/** Split markdown into pipe tables → array of tables → rows → cells. */
function parseMarkdownTables(md: string): string[][][] {
  const tables: string[][][] = [];
  let cur: string[][] | null = null;
  for (const raw of md.split(/\r?\n/)) {
    const t = raw.trim();
    if (t.startsWith("|") && t.endsWith("|") && t.length > 1) {
      const cells = t.slice(1, -1).split("|").map((c) => c.trim());
      if (cells.every((c) => c === "" || /^:?-{2,}:?$/.test(c))) continue; // separator
      if (!cur) {
        cur = [];
        tables.push(cur);
      }
      cur.push(cells);
    } else {
      cur = null;
    }
  }
  return tables;
}

function summarise(d: SupplierDimensions): string | undefined {
  const lwh = [d.length_cm, d.width_cm, d.height_cm].filter((n) => n != null);
  const parts: string[] = [];
  if (lwh.length === 3) parts.push(`${d.length_cm}×${d.width_cm}×${d.height_cm} cm`);
  if (d.weight_g != null) parts.push(d.weight_g >= 1000 ? `${(d.weight_g / 1000).toFixed(2)} kg` : `${d.weight_g} g`);
  return parts.length ? parts.join(", ") : undefined;
}

/**
 * Plain-English reasons a size should not be trusted without a person checking it.
 *
 * Seen in real scrapes (28 Oct backup): an ice pack at 18 kg, a palm-sized TENS
 * unit at 1 kg, a neck pillow 1 cm thick. Each was then drawn at that scale.
 * Pure and dependency-free so the Setup screen can run it in the browser.
 */
export function sizeWarnings(d: {
  length_cm?: number;
  width_cm?: number;
  height_cm?: number;
  weight_g?: number;
  basis?: "product" | "package";
}): string[] {
  const out: string[] = [];
  const sides = [d.length_cm, d.width_cm, d.height_cm].filter((n): n is number => typeof n === "number" && n > 0);
  if (d.basis === "package") {
    out.push("This size came from the shipping box, not the product. Measure or look up the product itself.");
  }
  if (sides.length === 3 && d.weight_g) {
    // g/cm³. Plastic is about 1, metal 2.7 to 8. A product denser than 3 is a
    // carton weight or a mixed-up unit; lighter than 0.003 is a crushed-flat box.
    const density = d.weight_g / (sides[0] * sides[1] * sides[2]);
    if (density > 3) out.push(`The weight (${fmtWeight(d.weight_g)}) is far too heavy for that size, so one of them is probably the carton.`);
    else if (density < 0.003) out.push(`The weight (${fmtWeight(d.weight_g)}) is far too light for that size. Check both numbers.`);
  }
  if (sides.length >= 2 && Math.max(...sides) >= 10 * Math.min(...sides) && Math.min(...sides) < 1.5 && Math.max(...sides) < 60) {
    out.push(`One side is only ${Math.min(...sides)} cm. Fine for a pad or a sheet, wrong for anything with real thickness.`);
  }
  if (d.weight_g && d.weight_g > 20000) out.push(`${fmtWeight(d.weight_g)} is heavier than almost anything sold here.`);
  return out;
}

/** 1688 colour option names, longest first so 浅灰色 wins over 灰色. */
const ZH_COLOUR: Array<[string, string]> = [
  ["浅灰色", "light grey"], ["深灰色", "dark grey"], ["浅紫色", "light purple"], ["深紫色", "dark purple"],
  ["浅绿色", "light green"], ["深绿色", "dark green"], ["军绿色", "army green"], ["墨绿色", "dark green"],
  ["浅蓝色", "light blue"], ["深蓝色", "dark blue"], ["天蓝色", "sky blue"], ["藏青色", "navy"], ["宝蓝色", "royal blue"],
  ["酒红色", "wine red"], ["玫红色", "rose red"], ["粉红色", "pink"], ["浅粉色", "light pink"], ["米白色", "off-white"],
  ["卡其色", "khaki"], ["咖啡色", "coffee brown"], ["驼色", "camel"], ["杏色", "apricot"], ["桃色", "peach"],
  ["灰色", "grey"], ["黑色", "black"], ["白色", "white"], ["红色", "red"], ["蓝色", "blue"], ["绿色", "green"],
  ["黄色", "yellow"], ["橙色", "orange"], ["粉色", "pink"], ["紫色", "purple"], ["米色", "beige"], ["棕色", "brown"],
  ["银色", "silver"], ["金色", "gold"], ["透明", "clear"], ["彩色", "multicolour"],
];

/**
 * English names for a listing's colour options, for the Setup colour choice.
 * 1688 option lists mix colours with other variants ("英文版" = English version,
 * "空白米珠盒" = blank box), so an option with no known colour word is dropped.
 * Pure and dependency-free: the Setup screen runs it in the browser.
 */
export function englishColours(options: string[] | undefined): string[] {
  const out: string[] = [];
  for (const raw of options ?? []) {
    const t = raw.trim();
    if (!t) continue;
    if (!/[㐀-鿿]/.test(t)) { if (!out.includes(t)) out.push(t); continue; }
    const hit = ZH_COLOUR.find(([zh]) => t.includes(zh));
    if (hit && !out.includes(hit[1])) out.push(hit[1]);
  }
  return out;
}

/**
 * sizeWarnings for the size the prompts will actually use: the one typed in Setup
 * when there is one (its sides only: the scraped weight and "shipping box" label
 * described the scraped numbers), otherwise the scrape.
 */
export function effectiveSizeWarnings(
  scraped: SupplierDimensions | undefined,
  typed: { length?: string; width?: string; height?: string },
): string[] {
  const cm = (v?: string) => {
    const m = String(v ?? "").match(/([\d.]+)\s*(cm|mm|in\b|inch|")?/i);
    if (!m) return undefined;
    const n = parseFloat(m[1]);
    const u = (m[2] ?? "cm").toLowerCase();
    return !isFinite(n) || n <= 0 ? undefined : u === "mm" ? n / 10 : u.startsWith("in") || u === '"' ? n * 2.54 : n;
  };
  if (typed.length || typed.width || typed.height) {
    return sizeWarnings({ length_cm: cm(typed.length), width_cm: cm(typed.width), height_cm: cm(typed.height) });
  }
  return scraped ? sizeWarnings(scraped) : [];
}

function fmtWeight(g: number): string {
  return g >= 1000 ? `${(g / 1000).toFixed(g >= 10000 ? 0 : 1)} kg` : `${Math.round(g)} g`;
}

/** Recompute the human summary after dimensions are merged from several sources. */
export function summariseDimensions(d: SupplierDimensions): string | undefined {
  return summarise(d);
}

/**
 * Last-resort dimension/weight scan of free text (Amazon specifications,
 * description, feature bullets) — many listings put the size/weight only in
 * prose, which the structured 1688/Amazon tables miss. Fills gaps only; the
 * structured sources remain authoritative when present.
 */
export function dimensionsFromText(text?: string): SupplierDimensions {
  const dims: SupplierDimensions = {};
  if (!text) return dims;
  const t = text.replace(/,/g, " ");

  // Each number can carry its own unit mark and axis label BEFORE the separator,
  // e.g. "25\"L x 15.75\"W x 1\"H" (inch-mark + L/W/H per number) as well as the
  // plain "8.75 x 2 x 7.75 inches" and "63.5 x 40 x 2.5 cm" forms. The old regex
  // required the "x" to sit right after the number, so the labelled-inch form
  // (common on Amazon listings) matched nothing and the item came through with
  // weight only and no real size — the AI then guessed the scale.
  const sep = `\\s*(?:"|''|in\\b|inch\\w*|cm|mm)?\\s*[LWHDlwhd]?\\s*`;
  const lwh = t.match(
    new RegExp(
      `([\\d.]+)${sep}[x×*]${sep}([\\d.]+)${sep}[x×*]${sep}([\\d.]+)\\s*(cm|centimet\\w*|mm|inch\\w*|in\\b|")?`,
      "i",
    ),
  );
  if (lwh) {
    // Read the unit from the MATCHED segment only (the whole prose may mention
    // "cm" elsewhere). Inch marks / "in" / no unit → inches; default inches.
    const seg = lwh[0];
    const f = /cm|centimet/i.test(seg) ? 1 : /\bmm\b/i.test(seg) ? 0.1 : 2.54;
    dims.length_cm = +(+lwh[1] * f).toFixed(1);
    dims.width_cm = +(+lwh[2] * f).toFixed(1);
    dims.height_cm = +(+lwh[3] * f).toFixed(1);
  }

  // Prefer a labelled weight ("Item Weight: 0.7 lbs"); fall back to an
  // unambiguous standalone weight (never bare "g", which is too noisy).
  const w =
    t.match(/(?:item\s+)?weight[:\s]*(\d+(?:\.\d+)?)\s*(kg|kilograms?|g|grams?|lbs?|pounds?|oz|ounces?)/i) ||
    t.match(/\b(\d+(?:\.\d+)?)\s*(kg|kilograms?|lbs?|pounds?|oz|ounces?)\b/i);
  if (w) {
    const n = +w[1];
    const u = w[2].toLowerCase();
    dims.weight_g =
      u.startsWith("kg") || u.startsWith("kilo")
        ? Math.round(n * 1000)
        : u.startsWith("lb") || u.startsWith("pound")
          ? Math.round(n * 453.6)
          : u.startsWith("oz") || u.startsWith("ounce")
            ? Math.round(n * 28.35)
            : n; // grams
  }

  dims.summary = summarise(dims);
  return dims;
}

export function parse1688Specs(markdown?: string): {
  attributes: Record<string, string>;
  dimensions: SupplierDimensions;
} {
  const attributes: Record<string, string> = {};
  const dimensions: SupplierDimensions = {};
  if (!markdown) return { attributes, dimensions };

  // 1688 renders in Chinese OR an auto-translated English page depending on the
  // proxy geo — match dimension headers in both languages.
  const isLen = (c: string) => /^(长|length)/i.test(c);
  const isWid = (c: string) => /^(宽|width)/i.test(c);
  const isHei = (c: string) => /^(高|height)/i.test(c);
  const isVol = (c: string) => /^(体积|volume)/i.test(c);
  const isWei = (c: string) => /^(重量|weight)/i.test(c);

  // A size written as a product attribute ("尺寸: 140*78cm") describes the product;
  // the length/width/height/volume/weight table is 1688's per-SKU logistics block,
  // i.e. the shipping box. Collect both and prefer the attribute.
  const productDims: SupplierDimensions = {};
  for (const rows of parseMarkdownTables(markdown)) {
    // Dimension table: a header row with ≥3 of length/width/height/volume/weight.
    const headerIdx = rows.findIndex(
      (r) => r.filter((c) => isLen(c) || isWid(c) || isHei(c) || isVol(c) || isWei(c)).length >= 3,
    );
    if (headerIdx >= 0 && rows[headerIdx + 1]) {
      const header = rows[headerIdx];
      const data = rows[headerIdx + 1];
      header.forEach((h, j) => {
        const v = num(data[j]);
        if (v == null) return;
        if (isLen(h)) dimensions.length_cm = v;
        else if (isWid(h)) dimensions.width_cm = v;
        else if (isHei(h)) dimensions.height_cm = v;
        else if (isVol(h)) dimensions.volume_cm3 = v;
        else if (isWei(h)) dimensions.weight_g = /kg|千克|公斤/i.test(h) ? v * 1000 : v;
      });
      continue;
    }

    // Otherwise treat as a key/value attribute table (pairs across each row).
    for (const r of rows) {
      for (let i = 0; i + 1 < r.length; i += 2) {
        const k = r[i];
        const v = r[i + 1];
        if (!k || !v) continue;
        attributes[KEY_MAP[k] ?? k] = v;
        // Some listings embed L*W*H in a value, e.g. "11*7*3cm".
        const m = v.match(/(\d+(?:\.\d+)?)\s*[*x×]\s*(\d+(?:\.\d+)?)\s*[*x×]\s*(\d+(?:\.\d+)?)/);
        if (!m) continue;
        const target = /包装|外箱|箱规|package|carton|packing/i.test(k) ? dimensions : productDims;
        if (target.length_cm == null) {
          target.length_cm = +m[1];
          target.width_cm = +m[2];
          target.height_cm = +m[3];
        }
      }
    }
  }

  if (productDims.length_cm != null) {
    // Keep the table's weight: it is the only weight 1688 gives, and the gross
    // shipping weight is a closer guess than none. Volume belonged to the box.
    const out: SupplierDimensions = { ...productDims, weight_g: dimensions.weight_g, basis: "product" };
    out.summary = summarise(out);
    return { attributes, dimensions: out };
  }
  if (dimensions.length_cm != null) dimensions.basis = "package";
  dimensions.summary = summarise(dimensions);
  return { attributes, dimensions };
}

/** Map 1688 actor spec pairs (Chinese keys) to normalized english keys. */
export function mapSpecPairs(pairs: Array<{ name: string; value: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { name, value } of pairs) {
    if (!name || !value) continue;
    out[KEY_MAP[name] ?? name] = value;
  }
  return out;
}

/** Derive dimensions from Amazon spec attributes (fallback; inches → cm). */
/**
 * Read a size line the way Amazon writes it, into centimetres. Handles TWO or three numbers, an axis letter on
 * each number (L / W / H / D / T), a unit mark or word on each number or once at the end, and every spelling of
 * the unit:
 *   140L x 78W centimetres      (two numbers, British spelling: this one used to come through size-less)
 *   25"L x 15.75"W x 1"H        8.75 x 2 x 7.75 inches      63.5 x 40 x 2.5 cm      10 x 5 cm
 * Labelled numbers are assigned by their letter, unlabelled ones in the order length, width, height.
 * No unit means inches (a US Amazon listing). Returns null when there are fewer than two numbers.
 */
export function parseDimensionString(
  text: string,
): { length_cm?: number; width_cm?: number; height_cm?: number } | null {
  const t = text.replace(/,/g, " ");
  const segs = t.split(/\s*[x×*]\s*/i).slice(0, 3);
  const nums: Array<{ n: number; axis: string | null }> = [];
  for (const seg of segs) {
    const m = seg.match(/(\d+(?:\.\d+)?)\s*(?:"|''|in\w*|cm|mm|centimet\w*|millimet\w*)?\s*([LWHDT])?(?![a-z])/i);
    if (!m) break;
    nums.push({ n: parseFloat(m[1]), axis: m[2] ? m[2].toUpperCase() : null });
  }
  if (nums.length < 2) return null;
  const f = /\bcm\b|centimet/i.test(t) ? 1 : /\bmm\b|millimet/i.test(t) ? 0.1 : 2.54;
  const out: { length_cm?: number; width_cm?: number; height_cm?: number } = {};
  const slots: Array<["length_cm" | "width_cm" | "height_cm", string[]]> = [
    ["length_cm", ["L"]],
    ["width_cm", ["W"]],
    ["height_cm", ["H", "D", "T"]],
  ];
  const labelled = nums.every((x) => x.axis);
  nums.forEach((x, i) => {
    const key = labelled ? slots.find(([, letters]) => letters.includes(x.axis!))?.[0] : slots[i]?.[0];
    if (key && out[key] == null) out[key] = +(x.n * f).toFixed(1);
  });
  return Object.keys(out).length ? out : null;
}

export function amazonDimensions(
  attributes: Array<{ key: string; value: string }>,
): SupplierDimensions {
  const dims: SupplierDimensions = {};
  const find = (re: RegExp) => attributes.find((a) => re.test(a.key))?.value;

  // "Product Dimensions" / "Item Dimensions" describe the product. Amazon often
  // lists "Package Dimensions" first, and taking the first match drew the brace
  // at the size of its box. The package size is only a last resort, and says so.
  const productSize = attributes.find((a) => /dimension/i.test(a.key) && !/package|packag|shipping|box/i.test(a.key))?.value;
  const pd = productSize ?? find(/dimension/i);
  if (pd) {
    const parsed = parseDimensionString(pd);
    if (parsed) Object.assign(dims, parsed, { basis: productSize ? "product" : "package" });
  }
  const wt = find(/item weight|^weight/i); // "13.7 ounces"
  if (wt) {
    const m = wt.match(/([\d.]+)\s*(ounce|oz|gram|g|kilogram|kg|pound|lb)/i);
    if (m) {
      const n = +m[1];
      const u = (m[2] ?? "").toLowerCase();
      dims.weight_g = u.startsWith("oz") || u.startsWith("ounce")
        ? Math.round(n * 28.35)
        : u.startsWith("kg") || u.startsWith("kilo")
          ? Math.round(n * 1000)
          : u.startsWith("lb") || u.startsWith("pound")
            ? Math.round(n * 453.6)
            : n;
    }
  }
  dims.summary = summarise(dims);
  return dims;
}
