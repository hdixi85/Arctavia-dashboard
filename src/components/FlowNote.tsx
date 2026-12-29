/** Mi van ezen a fülön, és mikor kerül tovább a játék (Dani 2026-12-28: „a projectek jatekok es kereses kozott nem egyertelmu a kulonbseg”). Sorrend: Kereső → Játékok → Tesztelés → Projektek. */
const TEXT = {
  bejovo: <><b>Levélben kerestek minket, és még nem dőlt el, érdekel-e.</b> Jobbra húzva a Játékok közé kerül, balra húzva elutasítjuk. Amelyik átmegy a szűrőn, magától a Játékok közé kerül.</>,
  kereso: <><b>Mi kerestük, még nem levelezünk velük.</b> Jobbra húzva a Játékok közé kerül, és a Claude megírja a megkereső levelet.</>,
  jatekok: <><b>Ami érdekel minket.</b> Innen megy a levél és a teszt. Ha a teszt jó, és továbbviszed, a játék a Projektek közé kerül.</>,
  elutasitott: <><b>Amire nemet mondtunk.</b> Elöl azok, ahol az elutasító levél még nem ment ki: itt a fejlesztő nem tud róla, bátran visszavonhatod. A többinél „Mégis érdekel”.</>,
  asztalon: <><b>Amire igent mondtál, és most előkészítjük:</b> teszt, elemzés, időpont a fejlesztővel. Magától ide semmi nem kerül. Ha megegyeztek, a „Futó projekt” gombbal indul el.</>,
  projektek: <><b>Ami már elindult:</b> megegyeztünk, dolgozunk rajta. Az Asztalról kerül ide, amikor te elindítod.</>,
} as const;
export function FlowNote({ at }: { at: keyof typeof TEXT }) {
  return <p className="small muted" style={{ margin: '10px 0' }} data-testid="flow-note">{TEXT[at]}</p>;
}
