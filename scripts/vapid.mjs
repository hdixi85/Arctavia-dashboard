// VAPID kulcspár generálása a push értesítéshez. Futtatás: npm run vapid
// A kimenetet a szerver titkos beállításai közé kell tenni (NEM a repóba).
import { generateVAPIDKeys } from 'web-push';
const k = generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}\nVAPID_SUBJECT=mailto:info@arctavia.games`);
