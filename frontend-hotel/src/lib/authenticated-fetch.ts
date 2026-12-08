export function authenticatedFetch(url: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  const token = window.localStorage.getItem("token");
  if (token) headers.set("Authorization", "Bearer " + token);
  return fetch(url, { ...init, headers, cache: "no-store", redirect: "error" });
}

export async function downloadInvoice(baseUrl: string, id: number, format: "pdf" | "xml") {
  const response = await authenticatedFetch(baseUrl + "/" + id + "/" + format);
  if (!response.ok) throw new Error("No se pudo descargar la factura.");
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = "Factura_" + id + "." + format;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
