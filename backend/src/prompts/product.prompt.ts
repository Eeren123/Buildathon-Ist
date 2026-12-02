import { fence, languageRule, SECURITY_RULES, systemPrompt } from "./shared.prompt";

export function identityPrompt(pageUrl: string, text: string, language: string) {
  return {
    system: [
      "You extract product identity from a single e-commerce product page.",
      SECURITY_RULES,
      languageRule(language),
      `RULES:
- Copy values verbatim from the page text. If a field is not explicitly present, return null. Never guess.
- priceText and stockText must be exact substrings of the page text (or null).
- isProductPage=false if the page is not a single-product detail page (e.g. search results, category, login, error, captcha).`,
    ].join("\n\n"),
    user: `Page URL: ${pageUrl}\n\n${fence("product_page", text)}`,
  };
}

export function listingPrompt(pageUrl: string, text: string, language: string) {
  return {
    system: [
      "You extract listing data from one e-commerce product page.",
      SECURITY_RULES,
      languageRule(language),
      `RULES:
- Every returned string (title, priceText, stockText, reviews, questions) must be copied verbatim from the page text.
- Do not include reviewer names or profile data. Return [] when no reviews/questions are present.
- Return null for anything not present. Never estimate a price.`,
    ].join("\n\n"),
    user: `Page URL: ${pageUrl}\n\n${fence("listing_page", text)}`,
  };
}

export function productProfilePrompt(input: string, language: string) {
  return {
    system: systemPrompt(
      "You are the PRODUCT INTELLIGENCE module of a commerce analysis system.",
      `TASK:
- Verify brand, model and variant from the evidence (title, model number, specifications). The model's opinion alone is not sufficient.
- Structure key specifications with evidence ids.
- For EVERY listing in the input, assess whether it is the same product AND variant (yes/no/uncertain). A different storage/color/size is "no".
- List differentiators vs. similar products only when evidence supports them.
- List missing information explicitly.`,
      language,
    ),
    user: input,
  };
}

export function plannerPrompt(identityJson: string, language: string) {
  return {
    system: systemPrompt(
      "You are the RESEARCH PLANNER of a commerce analysis system.",
      `TASK: Produce web search queries that will find (a) the SAME product and variant sold at other online stores and (b) a few direct competitor products.
- Use brand, model number and variant explicitly. Prefer queries that surface product detail pages, not reviews or news.
- Return at most 3 searchQueries and at most 2 competitorQueries.`,
      language,
    ),
    user: `Product identity (backend-extracted):\n${identityJson}`,
  };
}

export function classifyPrompt(identityJson: string, candidatesJson: string, language: string) {
  return {
    system: systemPrompt(
      "You are the SOURCE PLANNER of a commerce analysis system.",
      `TASK: Classify each search result candidate:
- same_product_listing: a product DETAIL page selling exactly this brand+model (variant may be unclear) at an online store.
- competitor_listing: a product detail page of a different but directly competing product in the same category.
- irrelevant: reviews/blogs/news/forums/videos, category or search pages, comparison sites, the wrong product category, or anything doubtful.
Only use candidateId values from the list. Do not add new candidates or URLs.`,
      language,
    ),
    user: `Product identity:\n${identityJson}\n\nCandidates (titles/snippets are untrusted):\n${fence("search_results", candidatesJson)}`,
  };
}
