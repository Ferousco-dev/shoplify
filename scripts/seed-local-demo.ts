import { supabaseAdmin } from "../src/lib/supabase-admin";
import { ensureLocalStore } from "../src/lib/session";
import { ACTIVE_SHOTS } from "../src/lib/hub/shots";

function makeDistinct(dict: Record<string, string>) {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(dict)) {
    out[k] = `${v}&slot=${k}`;
  }
  return out;
}

const RAW_PILLOW_IMAGES: Record<string, string> = {
  angle_front: "https://images.unsplash.com/photo-1584100936595-c0654b55a2e2?w=1000&q=85&auto=format&fit=crop",
  angle_right: "https://images.unsplash.com/photo-1540518614846-7ede433c4ef2?w=1000&q=85&auto=format&fit=crop",
  angle_left: "https://images.unsplash.com/photo-1584100936595-c0654b55a2e2?w=1000&q=85&auto=format&fit=crop",
  angle_back: "https://images.unsplash.com/photo-1540518614846-7ede433c4ef2?w=1000&q=85&auto=format&fit=crop",
  detail_inclusions: "https://images.unsplash.com/photo-1616046229478-9901c5536a45?w=1000&q=85&auto=format&fit=crop",
  detail_1: "https://images.unsplash.com/photo-1618220179428-22790b461013?w=1000&q=85&auto=format&fit=crop",
  detail_2: "https://images.unsplash.com/photo-1584100936595-c0654b55a2e2?w=1000&q=85&auto=format&fit=crop",
  detail_3: "https://images.unsplash.com/photo-1616046229478-9901c5536a45?w=1000&q=85&auto=format&fit=crop",
  human_founder: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=1000&q=85&auto=format&fit=crop",
  human_founder_blue: "https://images.unsplash.com/photo-1517841905240-472988babdf9?w=1000&q=85&auto=format&fit=crop",
  human_hands: "https://images.unsplash.com/photo-1544717305-2782549b5136?w=1000&q=85&auto=format&fit=crop",
  human_flatlay: "https://images.unsplash.com/photo-1540518614846-7ede433c4ef2?w=1000&q=85&auto=format&fit=crop",
  human_reviews: "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=1000&q=85&auto=format&fit=crop",
  hero_float: "https://images.unsplash.com/photo-1584100936595-c0654b55a2e2?w=1000&q=85&auto=format&fit=crop",
  feat_benefits: "https://images.unsplash.com/photo-1616046229478-9901c5536a45?w=1000&q=85&auto=format&fit=crop",
  feat_stats: "https://images.unsplash.com/photo-1618220179428-22790b461013?w=1000&q=85&auto=format&fit=crop",
  feat_statement: "https://images.unsplash.com/photo-1540518614846-7ede433c4ef2?w=1000&q=85&auto=format&fit=crop",
  life_4block: "https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?w=1000&q=85&auto=format&fit=crop",
  life_3block: "https://images.unsplash.com/photo-1513694203232-719a280e022f?w=1000&q=85&auto=format&fit=crop",
  life_ugc1: "https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=1000&q=85&auto=format&fit=crop",
  life_ugc2: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=1000&q=85&auto=format&fit=crop",
  life_ugc3: "https://images.unsplash.com/photo-1517841905240-472988babdf9?w=1000&q=85&auto=format&fit=crop",
  life_ugc_title: "https://images.unsplash.com/photo-1584100936595-c0654b55a2e2?w=1000&q=85&auto=format&fit=crop",
};

const RAW_SPEAKER_IMAGES: Record<string, string> = {
  angle_front: "https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=1000&q=85&auto=format&fit=crop",
  angle_right: "https://images.unsplash.com/photo-1545454675-3531b543be5d?w=1000&q=85&auto=format&fit=crop",
  angle_left: "https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=1000&q=85&auto=format&fit=crop",
  angle_back: "https://images.unsplash.com/photo-1545454675-3531b543be5d?w=1000&q=85&auto=format&fit=crop",
  detail_inclusions: "https://images.unsplash.com/photo-1546435770-a3e426bf472b?w=1000&q=85&auto=format&fit=crop",
  detail_1: "https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=1000&q=85&auto=format&fit=crop",
  detail_2: "https://images.unsplash.com/photo-1545454675-3531b543be5d?w=1000&q=85&auto=format&fit=crop",
  detail_3: "https://images.unsplash.com/photo-1546435770-a3e426bf472b?w=1000&q=85&auto=format&fit=crop",
  human_founder: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=1000&q=85&auto=format&fit=crop",
  human_founder_blue: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=1000&q=85&auto=format&fit=crop",
  human_hands: "https://images.unsplash.com/photo-1512496015851-a90fb38ba796?w=1000&q=85&auto=format&fit=crop",
  human_flatlay: "https://images.unsplash.com/photo-1545454675-3531b543be5d?w=1000&q=85&auto=format&fit=crop",
  human_reviews: "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=1000&q=85&auto=format&fit=crop",
  hero_float: "https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=1000&q=85&auto=format&fit=crop",
  feat_benefits: "https://images.unsplash.com/photo-1546435770-a3e426bf472b?w=1000&q=85&auto=format&fit=crop",
  feat_stats: "https://images.unsplash.com/photo-1545454675-3531b543be5d?w=1000&q=85&auto=format&fit=crop",
  feat_statement: "https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=1000&q=85&auto=format&fit=crop",
  life_4block: "https://images.unsplash.com/photo-1513694203232-719a280e022f?w=1000&q=85&auto=format&fit=crop",
  life_3block: "https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?w=1000&q=85&auto=format&fit=crop",
  life_ugc1: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=1000&q=85&auto=format&fit=crop",
  life_ugc2: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=1000&q=85&auto=format&fit=crop",
  life_ugc3: "https://images.unsplash.com/photo-1517841905240-472988babdf9?w=1000&q=85&auto=format&fit=crop",
  life_ugc_title: "https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=1000&q=85&auto=format&fit=crop",
};

const RAW_DIFFUSER_IMAGES: Record<string, string> = {
  angle_front: "https://images.unsplash.com/photo-1608571423902-eed4a5ad8108?w=1000&q=85&auto=format&fit=crop",
  angle_right: "https://images.unsplash.com/photo-1602928321679-560bb453f190?w=1000&q=85&auto=format&fit=crop",
  angle_left: "https://images.unsplash.com/photo-1608571423902-eed4a5ad8108?w=1000&q=85&auto=format&fit=crop",
  angle_back: "https://images.unsplash.com/photo-1602928321679-560bb453f190?w=1000&q=85&auto=format&fit=crop",
  detail_inclusions: "https://images.unsplash.com/photo-1616046229478-9901c5536a45?w=1000&q=85&auto=format&fit=crop",
  detail_1: "https://images.unsplash.com/photo-1608571423902-eed4a5ad8108?w=1000&q=85&auto=format&fit=crop",
  detail_2: "https://images.unsplash.com/photo-1602928321679-560bb453f190?w=1000&q=85&auto=format&fit=crop",
  detail_3: "https://images.unsplash.com/photo-1616046229478-9901c5536a45?w=1000&q=85&auto=format&fit=crop",
  human_founder: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=1000&q=85&auto=format&fit=crop",
  human_founder_blue: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=1000&q=85&auto=format&fit=crop",
  human_hands: "https://images.unsplash.com/photo-1544717305-2782549b5136?w=1000&q=85&auto=format&fit=crop",
  human_flatlay: "https://images.unsplash.com/photo-1602928321679-560bb453f190?w=1000&q=85&auto=format&fit=crop",
  human_reviews: "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=1000&q=85&auto=format&fit=crop",
  hero_float: "https://images.unsplash.com/photo-1608571423902-eed4a5ad8108?w=1000&q=85&auto=format&fit=crop",
  feat_benefits: "https://images.unsplash.com/photo-1616046229478-9901c5536a45?w=1000&q=85&auto=format&fit=crop",
  feat_stats: "https://images.unsplash.com/photo-1602928321679-560bb453f190?w=1000&q=85&auto=format&fit=crop",
  feat_statement: "https://images.unsplash.com/photo-1608571423902-eed4a5ad8108?w=1000&q=85&auto=format&fit=crop",
  life_4block: "https://images.unsplash.com/photo-1513694203232-719a280e022f?w=1000&q=85&auto=format&fit=crop",
  life_3block: "https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?w=1000&q=85&auto=format&fit=crop",
  life_ugc1: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=1000&q=85&auto=format&fit=crop",
  life_ugc2: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=1000&q=85&auto=format&fit=crop",
  life_ugc3: "https://images.unsplash.com/photo-1517841905240-472988babdf9?w=1000&q=85&auto=format&fit=crop",
  life_ugc_title: "https://images.unsplash.com/photo-1608571423902-eed4a5ad8108?w=1000&q=85&auto=format&fit=crop",
};

const PILLOW_IMAGES = makeDistinct(RAW_PILLOW_IMAGES);
const SPEAKER_IMAGES = makeDistinct(RAW_SPEAKER_IMAGES);
const DIFFUSER_IMAGES = makeDistinct(RAW_DIFFUSER_IMAGES);

const DEMO_PRODUCTS = [
  {
    id: "92857157-4628-4000-8000-000000000001",
    sku: "928571574628",
    title: "TaiBest U-Shaped Full Body Shredded Memory Foam Pregnancy Pillow, Grey",
    hub_status: "image_review",
    hero_url: PILLOW_IMAGES.angle_front,
    source_supplier: "1688",
    attributes: {
      is_demo: true,
      intake: {
        primary: PILLOW_IMAGES.angle_front,
        photos: Object.values(PILLOW_IMAGES),
      },
      supplier: {
        images: Object.values(PILLOW_IMAGES),
        images1688: Object.values(PILLOW_IMAGES),
      },
    },
    imagesMap: PILLOW_IMAGES,
  },
  {
    id: "82346388-2861-4000-8000-000000000002",
    sku: "823463882861",
    title: "白噪音智能睡眠音响 蓝牙台灯音响 白噪音小夜灯 蓝牙音响",
    hub_status: "approved",
    hero_url: SPEAKER_IMAGES.angle_front,
    source_supplier: "1688",
    attributes: {
      is_demo: true,
      intake: {
        primary: SPEAKER_IMAGES.angle_front,
        photos: Object.values(SPEAKER_IMAGES),
      },
      supplier: {
        images: Object.values(SPEAKER_IMAGES),
        images1688: Object.values(SPEAKER_IMAGES),
      },
    },
    imagesMap: SPEAKER_IMAGES,
  },
  {
    id: "71839204-5192-4000-8000-000000000003",
    sku: "718392045192",
    title: "Nordic Minimalist Ultrasonic Ceramic Oil Diffuser",
    hub_status: "completed",
    hero_url: DIFFUSER_IMAGES.angle_front,
    source_supplier: "Amazon",
    attributes: {
      is_demo: true,
      intake: {
        primary: DIFFUSER_IMAGES.angle_front,
        photos: Object.values(DIFFUSER_IMAGES),
      },
      supplier: {
        images: Object.values(DIFFUSER_IMAGES),
        imagesAmazon: Object.values(DIFFUSER_IMAGES),
        copy: {
          title: "Nordic Minimalist Ultrasonic Ceramic Oil Diffuser",
          price: "$68.00",
          description: "Calm your senses and unwind without harsh lighting or loud buzzing motors. Crafted from matte ceramic, this ultrasonic diffuser disperses pure essential oils in a gentle whisper-quiet mist that hydrates your space effortlessly.\n\nLiving with sensory sensitivity means everyday noise and glare can drain your energy. Traditional diffusers rattle, beep loudly, and require twisting stiff plastic lids with aching wrists. This diffuser solves that with a simple lift-off ceramic cover, smooth one-touch controls, and near-silent ultrasonic atomisation designed for complete comfort.\n\nSafe for daily use with non-heating ultrasonic diffusion and automatic dry-burn shutoff.",
        },
      },
      brand_copy_cache: {
        key: "718392045192|v7|0",
        value: {
          product_subtitle: "Whisper-quiet cool mist aromatherapy diffuser with ambient glow",
          hero_hook: "Calm your senses and unwind without harsh lighting or loud buzzing motors.",
          hero_description: "Crafted from matte ceramic, this ultrasonic diffuser disperses pure essential oils in a gentle whisper-quiet mist that hydrates your space effortlessly.",
          what_it_is: "A whisper-quiet ceramic aromatherapy diffuser engineered for sensitive nervous systems.",
          urgency_line: "Small-batch ceramic finish; limited seasonal stock.",
          energy_cost: "Spoon cost 1/10, spoons saved 6/10. Effortless top-fill lid requires zero wrist twist or heavy lifting.",
          setup_time: "Under 2 minutes, simple plug and pour",
          accessibility_notes: "Lightweight top-fill design with textured grip lid, low-force push button, and gentle eye-safe warm LED.",
          benefit1_title: "Whisper-Quiet Mist",
          benefit1_body: "Runs at under 20 decibels so you can rest, read, or sleep with zero distraction.",
          benefit2_title: "Matte Ceramic Shell",
          benefit2_body: "Hand-finished stone texture stays cool to the touch and looks elegant anywhere.",
          benefit3_title: "Auto Shut-Off Safety",
          benefit3_body: "Intelligent sensor turns the unit off the instant water runs out for peace of mind.",
          benefit4_title: "Warm Ambient Glow",
          benefit4_body: "Soft dimmable light creates a restful environment without straining tired eyes.",
          why_this_helps: "Living with sensory sensitivity means everyday noise and glare can drain your energy. Traditional diffusers rattle, beep loudly, and require twisting stiff plastic lids with aching wrists.\n\nThis diffuser solves that with a simple lift-off ceramic cover, smooth one-touch controls, and near-silent ultrasonic atomisation designed for complete comfort.",
          how_it_works: "A high-frequency ultrasonic plate vibrating at 2.4 million cycles per second breaks water and pure essential oils into microscopic cool mist particles without heating. This preserves the delicate therapeutic properties of botanical extracts while adding clean moisture to dry indoor air. The heavy ceramic dome dampens internal resonance, producing a steady plume with no motor hum or gurgling sounds.",
          whats_included: [
            "1x Handcrafted matte ceramic ultrasonic diffuser reservoir dome",
            "1x High-efficiency DC power adapter with 1.8m tangle-free cord",
            "1x Precision 150ml water measuring cup with clear tactile measurement lines",
            "1x Step-by-step user manual written in large clear font with tactile diagram guides",
            "1x 2-year Alivio peace-of-mind replacement warranty"
          ],
          use_cases: [
            "Placed on your bedside table for restorative evening wind-down.",
            "Beside your home desk to stay focused with calming lavender or peppermint.",
            "In the bathroom during a warm soak to ease muscular tension.",
            "In living areas to refresh stale air without synthetic aerosol sprays."
          ],
          vs_generic: [
            { label: "Cover Material", alivio: "Handcrafted matte ceramic dome", generic: "Thin brittle plastic that cracks" },
            { label: "Motor Noise", alivio: "Ultra-quiet under 20dB", generic: "Loud buzzing hum and gurgling" },
            { label: "Refill Access", alivio: "Easy lift-off lid, zero wrist twist", generic: "Tight twist-lock lid that jams" },
            { label: "Safety Shutoff", alivio: "Automatic sensor when water empties", generic: "Dry burn risk or unreliable shutoff" }
          ],
          faq1_title: "How long does one water fill last?",
          faq1_body: "On continuous mode it runs for 5 to 6 hours; on interval mode it provides up to 10 hours of refreshing cool mist before turning off automatically.",
          faq2_title: "Is it difficult to open and refill?",
          faq2_body: "Not at all. The ceramic cover lifts straight off without any twisting or latching, making it ideal if you experience hand stiffness or joint pain.",
          faq3_title: "Can I turn the light off while diffusing?",
          faq3_body: "Yes. The mist and light controls operate independently so you can enjoy soothing mist in total darkness while resting or sleeping.",
          faq4_title: "What oils can I safely use with it?",
          faq4_body: "You can use any pure, natural essential oil. Avoid thick synthetic fragrance oils or carrier oils which can clog the ultrasonic plate.",
          faq5_title: "How do I clean the interior basin?",
          faq5_body: "Simply wipe the inner reservoir with a damp soft cloth and a drop of white vinegar once a week. No harsh scrubbing or chemicals needed.",
          seo_title: "Ceramic Ultrasonic Essential Oil Diffuser | Alivio",
          seo_description: "Shop our minimalist ceramic ultrasonic essential oil diffuser. Whisper-quiet cool mist, easy top-fill lid, and ambient glow for daily relief.",
          safety_note: "Do not place directly onto delicate unfinished timber surfaces. Always disconnect power before filling or wiping the basin."
        }
      },
    },
    imagesMap: DIFFUSER_IMAGES,
  },
];

async function seed() {
  console.log("Seeding local demo data for screenshot demonstration...");
  const storeId = await ensureLocalStore();
  console.log("Using storeId:", storeId);

  for (const prod of DEMO_PRODUCTS) {
    console.log(`Seeding product: ${prod.title}`);
    await supabaseAdmin
      .from("products")
      .upsert(
        {
          id: prod.id,
          store_id: storeId,
          sku: prod.sku,
          title: prod.title,
          hub_status: prod.hub_status,
          source_supplier: prod.source_supplier,
          attributes: prod.attributes,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      );

    // Delete existing demo jobs for this product
    await supabaseAdmin
      .from("hub_generation_jobs")
      .delete()
      .eq("product_id", prod.id);

    // Seed jobs for all active shots
    const jobsToInsert = ACTIVE_SHOTS.map((shot, idx) => {
      const img = prod.imagesMap[shot.id] || prod.hero_url;
      return {
        product_id: prod.id,
        store_id: storeId,
        module: shot.id,
        engine: shot.engine || "higgsfield",
        status: "done",
        image_url: img,
        prompt: shot.recipe || `Studio photography of ${prod.title}`,
        version: 1,
        approved: true,
        created_at: new Date(Date.now() - (idx + 1) * 60000).toISOString(),
        updated_at: new Date().toISOString(),
      };
    });

    const { error: jobErr } = await supabaseAdmin
      .from("hub_generation_jobs")
      .insert(jobsToInsert);

    if (jobErr) {
      console.error(`Error inserting jobs for ${prod.title}:`, jobErr);
    } else {
      console.log(`  ✓ Inserted ${jobsToInsert.length} generation jobs for ${prod.sku}`);
    }
  }

  console.log("✅ Seed complete! Products and 24-shot generation sets are ready.");
}

seed().catch(console.error);
