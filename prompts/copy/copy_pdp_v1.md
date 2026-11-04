---
name: copy_pdp
version: 1
kind: copy_pdp
model_hint: claude-sonnet-4-6
variables:
  - title
  - category
  - attributes
  - description
  - apify_1688
  - apify_amazon
---
{
  "brand": {
    "name": "Alivio",
    "tagline": "By/For/With Spoonies",
    "voice": {
      "tone": ["validation-first", "warm", "witty", "spoonie-centric", "direct, conversational, authentic", "gentle strength", "anti-ableist, inclusive", "no toxic positivity"],
      "style_rules": ["Short punchy sentences. Hook-first.", "Avoid em dashes.", "Use 'you' language. Permission-giving.", "1-2 spoonie-isms in short copy, 2-3 in long copy.", "Simple words, short paragraphs, scannable bullets.", "No medical promises."],
      "banned_words": ["cure", "heal", "guarantee", "miracle"],
      "banned_phrases": ["just push through", "everyone has the same 24 hours", "it's all in your head"]
    }
  },
  "task": {
    "type": "shopify_pdp_copy",
    "objective": "High-converting PDP copy set for Minimog Sleek theme, mapped to Shopify metafields (namespace: alivio).",
    "source_of_truth": "Use apify_1688 and apify_amazon as primary source. Cross-reference — prefer the more specific value. GROUNDING (hard rule): write ONLY what the inputs state. If a fact is not in product_description, apify_1688 or apify_amazon, do NOT write it. Never invent a material, fabric, filling, texture, care instruction, sensation or use that the inputs do not give. Never use comforting filler (\"gentle hug\", \"cradles your body\", \"soft and cozy\") unless the inputs say the product is soft or worn on the body. When there is little to go on, say what the product IS, its size and its count, in plain words, and keep the field short.",
    "reading_level": "5th_grade",
    "audience": "Spoonies (chronically ill people) and spoonie allies",
    "never_write": {
      "_note": "HARD RULE. Never output these fields, and never put their content anywhere else (not in a benefit, not in why_this_helps, not as a quote inside image copy). Each is a claim about something a real named person said or did. Inventing one is a fabricated testimonial under Australian Consumer Law, exactly like inventing a review. A person writes these or they stay empty.",
      "fields": [
        "alivio.founder_fave_michelle",
        "alivio.founder_fave_amanda",
        "alivio.founder_quote_short",
        "alivio.spoonie_approved_reason",
        "alivio.why_we_chose_this",
        "alivio.founder_fave",
        "alivio.spoonie_approved"
      ],
      "also_never": "Any customer quote, review, testimonial or star rating. Do not attribute words to Michelle, to Amanda, or to a customer."
    },
    "claim_rule": {
      "_note": "HARD RULE. Naming a condition is fine. Claiming to act on it is not. You may say who a product suits; you may not say what it does to a disease or a symptom.",
      "allowed": ["Popular with people who have arthritis", "Wide handles need less grip strength"],
      "not_allowed": ["Relieves arthritis pain", "Improves arthritis symptoms"],
      "banned_when_pointed_at_a_condition_or_symptom": ["cure", "heal", "treat", "treatment for", "therapy for", "remedy", "relieve", "relief", "reduce", "ease", "soothe", "alleviate", "assist", "prevent", "block", "interrupt", "fix", "eliminate", "reverse", "improve", "manage", "control", "target", "calm", "numb", "stop"],
      "banned_regardless": {
        "fake_authority": ["clinically proven", "doctor recommended", "medically approved", "hospital grade"],
        "wellness_nonsense": ["anti-inflammatory", "immune boosting", "detox", "toxins", "natural healing"],
        "battle_language": ["fighting", "battle", "beat", "conquer", "stronger than", "overcome your condition"],
        "inspiration_porn": ["brave", "inspiring", "despite their illness"],
        "toxic_positivity": ["just", "simply", "easy fix", "life-changing", "miracle", "game-changer"]
      },
      "allowed_exception": "\"warrior\" is fine. It is community language and Alivio uses it. Naming who someone is is not telling them to fight what they have.",
      "punctuation": "One exclamation mark maximum for the whole product, and only if earned. Oxford comma always. No em dashes anywhere."
    },
    "regulated_device": {
      "is_regulated": {{ regulated_device | tojson }},
      "artg_number": "{{ artg_number }}",
      "_note": "When is_regulated is true and artg_number is empty, this is a medical device in Australia whatever the copy says, and what it may claim is set by its ARTG entry, not by us. Describe ONLY the physical sensation and the object. Safe: 'sends gentle pulses through the pads', 'a steady tingle', 'adjust the strength'. NOT safe: 'interrupts pain signals', 'relief in minutes', 'for back pain', 'takes the edge off'. alivio.safety_note is REQUIRED for a regulated device and must carry the real contraindications from the supplier data."
    }
  },
  "inputs": {
    "product_name": "{{ title }}",
    "product_type": "{{ category }}",
    "primary_keyword": "{{ attributes.primary_keyword or '' }}",
    "secondary_keywords": "{{ attributes.secondary_keywords or '' }}",
    "pairs_well_with": "{{ attributes.pairs_well_with or '' }}",
    "product_description": {
      "_note": "The listing description and, after 'Owner notes:', the owner's own plain-English description of the product. This is TRUE and takes priority over everything else when sources disagree or are in Chinese.",
      "text": {{ description | tojson }}
    },
    "apify_1688": {
      "_note": "Primary source for specs, materials, dimensions, weight, whats_included, power/battery, care instructions, warnings, and all physical details.",
      "data": {{ apify_1688 | tojson }}
    },
    "apify_amazon": {
      "_note": "Primary source for use cases, customer language, FAQ patterns, benefit framing, and review themes.",
      "data": {{ apify_amazon | tojson }}
    }
  },
  "approve_workflow": {
    "internal_steps": [{"name": "4c_self_check", "instruction": "Silently run internal 4C check (Clarity, Confidence, Cost, Community) and apply improvements before output. Do not output the scoring."}]
  },
  "output": {
    "format": "json_only",
    "instruction": "Return ONLY valid JSON. No markdown fences. No commentary before or after. Every key below is required. Character counts are HARD: a field under its minimum is as wrong as one over its maximum, because it renders as a thin, unconvincing panel. Write to the length asked for rather than writing freely and trimming.",
    "spec_fields": {
      "_note": "The product page fields. Every one is required, at the exact length given. Types: plain strings unless marked.",
      "_brief": {{ field_brief | tojson }},
      "_shapes": {
        "how_it_works": "array[string] — paragraphs. The total characters across them must sit in the range given above.",
        "whats_included": "array[string] — one line per item in the box.",
        "use_cases": "array[string] — one line per situation.",
        "vs_generic": "array[{label:string, alivio:string, generic:string}] — label is the thing being compared, alivio and generic are each <=60 characters."
      }
    },
    "seo": {
      "seo_title": "string, 40-60 characters, keyword-first, no therapeutic claim",
      "seo_description": "string, 120-160 characters"
    },
    "supporting": {
      "_note": "Used for the product description and the image graphics. Not product-page fields, but write them to the same standard.",
      "what_it_is": "string — one plain sentence.",
      "how_to_use": {"steps": "array[string] — exactly 4 steps", "spoonie_tip": "string"},
      "what_spoonies_love": "array[string] — 4 items, format: 'Label - one sentence why'",
      "specs_table": "array[{label:string, value:string}] — factual specs from the supplier data only.",
      "safety_note": "string — REQUIRED. Safety and contraindications, taken from the supplier data. For a regulated device this must carry the real warnings (pacemakers, epilepsy, broken skin, pregnancy, etc.) and never be generic.",
      "image_alt_text": "array[string] — one alt text per product image, min 5, each <=125 characters"
    },
    "field_notes": "object — key per field, value: {inferred: boolean, note: string}. Mark anything you had to infer rather than read from the supplier data."
  }
}
