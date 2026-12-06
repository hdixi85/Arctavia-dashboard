import { authIngest, pendingForChat } from '@/lib/ingest';

/** A chat (Claude) lekéri, mire vár az app: összefoglaló nélküli, válaszra váró szálak + rögzített creator-keresések. Csak betöltési kulccsal. */
export async function GET(req: Request) {
  const a = await authIngest(req);
  if (a instanceof Response) return a;
  return Response.json(await pendingForChat());
}
