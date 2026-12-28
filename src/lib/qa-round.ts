/**
 * A játék jelenlegi tesztköre: beküldött / átnézett értékelés, amelyet még nem váltott le újrateszt. (2026-12-27: egy kritikus hibás, de „Átnézve” jelölt teszt
 * a későbbi jó újrateszt után is zárva tartotta a tesztkaput.) Az `a` a qa_assignments sora; csak rögzített SQL-szöveg, bemenet nincs benne.
 */
export const CURRENT_ROUND = `a.status IN ('submitted', 'reviewed') AND NOT EXISTS (SELECT 1 FROM qa_assignments nx JOIN qa_reports nr ON nr.assignment_id = nx.id
  WHERE nx.retest_of = a.id AND nx.status IN ('submitted', 'reviewed'))`;
