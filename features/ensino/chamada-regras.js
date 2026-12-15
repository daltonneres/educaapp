/* ==================================================================
   Educa+ — chamada-regras.js
   ------------------------------------------------------------------
   Normas da chamada num lugar só (usadas pelo script.js e pela aba
   Início). Mudou a regra? Mude aqui — telas, avisos e bloqueios leem
   destas constantes.

   • CHAMADA_PRAZO_DIAS: quantos dias depois da aula o PROFESSOR ainda
     consegue registrar a chamada sozinho. Passou disso, só a secretaria
     (Gestão › Registrar histórico de chamada).
   • CHAMADA_PENDENCIAS_INICIO: data a partir da qual uma aula sem
     chamada conta como PENDÊNCIA. Aulas anteriores não aparecem como
     pendentes para ninguém (professor, Início, Relatórios).
   • Transferência de turma: quando a secretaria passa uma turma para
     outro professor, a turma ganha `professorDesde` (AAAA-MM-DD). O
     professor atual só responde pelas pendências a partir dessa data;
     as anteriores ficam com a secretaria. Sem o campo, vale a data de
     início acima. Se a secretaria escolher "levar todo o histórico",
     `professorDesde` fica vazio e o novo professor assume tudo.
   ================================================================== */

export const CHAMADA_PRAZO_DIAS = 30;
export const CHAMADA_PENDENCIAS_INICIO = "2026-10-19";

/* Dias inteiros entre a data da aula e hoje (0 = hoje, 1 = ontem…). */
export function diasDesdeAula(dataISO, hojeISO){
  return Math.round((new Date(hojeISO + "T00:00:00") - new Date(dataISO + "T00:00:00")) / 86400000);
}

/* Professor ainda pode registrar sozinho? (hoje ou até CHAMADA_PRAZO_DIAS atrás) */
export function dentroDoPrazoProfessor(dataISO, hojeISO){
  const d = diasDesdeAula(dataISO, hojeISO);
  return d >= 0 && d <= CHAMADA_PRAZO_DIAS;
}

/* Primeira data em que uma aula desta turma sem chamada vira pendência. */
export function inicioPendenciasDaTurma(turma){
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(turma?.professorDesde || "")) ? turma.professorDesde : "";
  return desde > CHAMADA_PENDENCIAS_INICIO ? desde : CHAMADA_PENDENCIAS_INICIO;
}

/* A aula (turma + data) sem chamada conta como pendência? */
export function contaComoPendencia(turma, dataISO){
  return !!dataISO && dataISO >= inicioPendenciasDaTurma(turma);
}

/* "19/10/2026" */
export function dataBr(iso){
  const [a, m, d] = String(iso || "").split("-");
  return a && m && d ? `${d}/${m}/${a}` : "";
}

/* Quem era o professor da turma numa data — olha o histórico de
   transferências (turma.historicoProfessores: [{ professorId, professorNome, ate }]). */
export function professorDaTurmaNaData(turma, dataISO){
  const hist = Array.isArray(turma?.historicoProfessores) ? [...turma.historicoProfessores] : [];
  hist.sort((a, b) => String(a.ate || "").localeCompare(String(b.ate || "")));
  // chamadasLevadas "todas" = o histórico inteiro foi passado ao professor seguinte
  const anterior = hist.find(h => h.ate && dataISO <= h.ate && h.chamadasLevadas !== "todas");
  return anterior ? { professorId: anterior.professorId || "", professorNome: anterior.professorNome || "" }
                  : { professorId: turma?.professorId || "", professorNome: "" };
}
