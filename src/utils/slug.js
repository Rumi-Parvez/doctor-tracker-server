export function slugify(value = "") {
  return String(value)
    .toLowerCase()
    .trim()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);
}

export function uniqueSlug(base, suffix = "") {
  const clean = slugify(base) || "article";
  return suffix ? `${clean}-${suffix}` : clean;
}
