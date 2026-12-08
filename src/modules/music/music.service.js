const fs = require("node:fs");
const path = require("node:path");
const { AppError } = require("../../shared/errors");

const catalogPath = path.join(__dirname, "catalog.json");

async function getCatalog(query = {}) {
  let catalog;

  try {
    const raw = fs.readFileSync(catalogPath, "utf8");
    catalog = JSON.parse(raw.replace(/^\uFEFF/, ""));
    if (!Array.isArray(catalog.items)) throw new Error("Invalid catalog");
  } catch {
    throw new AppError("Music catalog could not be loaded", 500, "MUSIC_CATALOG_ERROR");
  }

  const q = String(query.q || "").trim().toLowerCase();
  const category = String(query.category || "").trim().toLowerCase();
  const limit = Math.min(Math.max(Number(query.limit) || 30, 1), 50);

  const items = catalog.items.filter((track) => {
    const matchesQuery =
      !q ||
      track.title.toLowerCase().includes(q) ||
      track.tags.some((tag) => tag.toLowerCase().includes(q));

    const matchesCategory =
      !category || track.category.toLowerCase() === category;

    return matchesQuery && matchesCategory;
  });

  return {
    items: items.slice(0, limit),
    total: items.length,
    categories: [...new Set(catalog.items.map((track) => track.category))],
  };
}

module.exports = { getCatalog };
