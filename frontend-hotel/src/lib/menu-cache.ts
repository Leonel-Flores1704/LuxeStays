export interface Dish {
  id: string;
  name: string;
  category: string;
  priceCents: number;
  available: boolean;
}

interface SavedMenu {
  dishes: Dish[];
  savedAt: string;
}

function cacheKey(baseUrl: string) {
  return `luxestays:restaurant-menu:v1:${baseUrl}`;
}

export function saveMenu(baseUrl: string, dishes: Dish[]) {
  try {
    const snapshot: SavedMenu = {
      savedAt: new Date().toISOString(),
      dishes: dishes.map(({ id, name, category, priceCents, available }) => ({
        id, name, category, priceCents, available,
      })),
    };
    window.localStorage.setItem(cacheKey(baseUrl), JSON.stringify(snapshot));
  } catch {
    // Room Service sigue disponible si el navegador bloquea el almacenamiento.
  }
}

export function readSavedMenu(baseUrl: string): SavedMenu | null {
  try {
    const raw = window.localStorage.getItem(cacheKey(baseUrl));
    if (raw === null) return null;

    const snapshot = JSON.parse(raw) as Partial<SavedMenu> | null;
    if (
      typeof snapshot?.savedAt !== "string"
      || !Number.isFinite(Date.parse(snapshot.savedAt))
      || !Array.isArray(snapshot.dishes)
      || !snapshot.dishes.every(dish => dish
        && (typeof dish.id === "string" || typeof dish.id === "number")
        && typeof dish.name === "string"
        && (typeof dish.category === "string" || dish.category == null)
        && Number.isFinite(dish.priceCents))
    ) return null;

    return { savedAt: snapshot.savedAt, dishes: snapshot.dishes };
  } catch {
    return null;
  }
}
