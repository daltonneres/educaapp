/* ==================================================================
   Educa+ — app.js
   ------------------------------------------------------------------
   Login real via Firebase Authentication (e-mail/senha) e leitura de
   dados no Cloud Firestore. Não há mais dados fictícios: tudo que a
   tela mostra vem do banco, a partir do usuário autenticado.

   Modelo de dados (veja DATABASE.md para o detalhe e exemplos prontos
   para colar no console do Firebase):

   usuarios/{uid}
     role: "aluno" | "responsavel" | "professor" | "instituicao"
     nome: string
     alunoId: string            // só quando role == "aluno"
     alunosIds: string[]        // só quando role == "responsavel"
     disciplina: string         // só quando role == "professor"
     disciplinas: string[]      // idem — professor pode dar mais de uma
     escolaId: string           // role == "professor": 1ª escola da lista abaixo, mantido só por compatibilidade
     escolasIds: string[]       // role == "professor" (pode dar aula em +1 unidade) ou "instituicao"

   alunos/{alunoId}
     nome, turma, foto, escolaId, contato
     situacao: "ativo" | "inativo" | "cancelado"   // sem o campo = ativo (cadastros antigos)
     matriculadoEm: "AAAA-MM-DD"    // alimenta "alunos novos" nas Estatísticas
     situacaoEm: "AAAA-MM-DD", motivoSaida: string   // quando virou inativo/cancelado
     notas: [] // campo antigo, não é mais usado (ver "atividades" e "notasAluno" abaixo)
     presenca: { percentual, faltasMes, registros: [{data,status}] }
     financeiro: { mensalidades: [{ id, competencia (\"AAAA-MM\"), valor,
                    vencimento (\"AAAA-MM-DD\"), status: \"pendente\"|\"pago\",
                    formaPagamento: \"dinheiro\"|\"pix\"|\"cartao\"|\"\", dataPagamento,
                    pixCopiaCola, codigoBarras, boletoPdfNome, boletoPdfDados,
                    boletoArquivoId, boletoArquivoPartes (carnê: PDF guardado em boletosArquivos/{id}_{n}) }] }
                  // lançado à mão pela secretaria na ficha do aluno (aba Financeiro)
                  // ou direto pela aba "Financeiro" da instituição; status/próxima
                  // cobrança/histórico exibidos na tela são sempre calculados em
                  // cima dessa lista (ver resumoFinanceiroAluno). pixCopiaCola,
                  // codigoBarras e boletoPdfDados (data URL base64, ver
                  // BOLETO_PDF_TAMANHO_MAX) são anexos opcionais, digitados/
                  // escolhidos à mão — ainda sem gateway/banco de verdade.
     comunicados: [{ titulo, data, urgente }]

   responsaveis/{id}        (cadastro na Gestão; ganha login quando criado
                              com e-mail/senha — nesse caso guarda também o
                              uid, pra editar os vínculos em "usuarios" junto)
     nome, escolaId, contato, alunosIds: [alunoId], uid?: string

   escolas/{escolaId}
     nome, uf, data
     catalogo?: { cursos: [{ id, nome, titulo, descricao, ativo }],
                  modalidades: [{ id, nome, descricao, ativo }],
                  salas: [{ id, nome, capacidade, descricao, ativo }] }
                // aba "Cursos e turmas" (ver cursos.js). Sem `catalogo`, valem as listas
                // padrão do código (CURSOS_POR_ESCOLA / MODALIDADES_POR_ESCOLA).
     turmas: [{ nome, alunos, faltasHoje, frequencia }]
     faltantes: [{ nome, turma, faltasMes, ultima }]
     alunos: [{ nome, turma }]
     // Não guarda mais financeiro/inadimplentes prontos: a aba "Financeiro" da
     // instituição soma, na hora, as mensalidades de cada aluno da unidade
     // (coleção `alunos`, ver acima) — sempre dado real, nunca texto digitado.

   turmas/{turmaId}      (turmas de um professor — coleção própria)
     nome, horario, sala, escola, escolaId, disciplina, professorId
     descricao?: string     // texto livre, editado na aba "Cursos e turmas"
     desativada?: boolean, desativadaEm?, desativadaMotivo?   // turma VIP (1 aluno só) cujo aluno foi
                // cancelado: some da tela do professor, continua na secretaria. Reativa se o aluno voltar a "ativo".
     alunos: [nomes]
     encontros: [{ dia: 0–6 (0 = domingo), inicio: "HH:MM", fim: "HH:MM" }]   // aba Horários;
                // `horario` (texto) continua sendo gravado a partir dele. Turmas antigas
                // sem `encontros` têm o texto lido na hora (ver horarios.js).

   horariosExcecoes/{turmaId_AAAA-MM-DD_indice}   (aba Horários — mudança de UMA aula:
                                    remarcada ou cancelada; o horário fixo da turma não muda)
     turmaId, turmaNome, escolaId, professorId, dataOriginal, encIdx
     tipo: "remarcada" | "cancelada", novaData, inicio, fim, sala, motivo
     alteradoPorId, alteradoPorNome, atualizadoEm

   anotacoesHorario/{id}   (aba Horários — anotação pessoal, só o autor lê)
     autorId, autorNome, autorRole, escolaId, titulo, texto, data, turmaId, turmaNome
     criadoEm, atualizadoEm

   conteudos/{conteudoId}   (banco de conteúdos do semestre, por disciplina)
     professorId, disciplina, texto
     — compartilhado entre todas as turmas do professor na mesma disciplina.
     atualizadoEm?, atualizadoPorId?, criadoPorId?   // quando professor ou secretaria edita/cria
     Editável pelo professor (aba Conteúdos) e pela secretaria (aba Conteúdos da Gestão);
     a edição também corrige registrosAula.conteudoTexto das chamadas que usaram o conteúdo.

   registrosAula/{turmaId_data}   (chamada + conteúdo de uma turma num dia,
                                    um documento por turma por dia — data no
                                    formato "AAAA-MM-DD")
     turmaId, professorId, escolaId, disciplina, data
     conteudoId, conteudoTexto, observacao
     presencas: { [nomeAluno]: "presente" | "falta" | "justificada" }
     observacoesAlunos: { [nomeAluno]: string }

   presencasAluno/{turmaId_data_nomeDoAluno}   (calendário do aluno/responsável —
                                    uma cópia "por aluno" de cada chamada salva,
                                    gravada junto com registrosAula; ver
                                    sincronizarCalendarioDaChamada)
     alunoKey: "escolaId:nome normalizado"    // liga o registro ao aluno (ver chaveAluno em calendario.js)
     alunoNome, escolaId, turmaId, turmaNome, disciplina, data
     status: "presente" | "falta" | "justificada"
     observacao: string          // observação do professor sobre o aluno naquele dia
     professorId, professorNome, atualizadoEm

   atividades/{atividadeId}   (uma prova/trabalho lançado pelo professor —
                                um documento por atividade, com a nota de
                                cada aluno da turma junto)
     turmaId, turmaNome, professorId, professorNome, escolaId, disciplina
     bimestre: 1 | 2
     nome (ex.: "Prova 1 — Frações"), data ("AAAA-MM-DD" do lançamento)
     notas: { [nomeAluno]: number }   // só entra quem tem nota lançada
     atualizadoEm

   certificadosAluno/{turmaId_livro_ano_nomeDoAluno}   (certificado de um livro,
                                anexado pela secretaria ou pelo professor —
                                hoje, um link do Drive. Recreação não entra
                                aqui: não tem módulo pra certificar. Mesmo
                                padrão de id determinístico de presencasAluno/
                                notasAluno, pra reanexar o mesmo módulo do
                                mesmo aluno atualizar em vez de duplicar)
     alunoKey, alunoNome, escolaId, turmaId, turmaNome, disciplina
     livro (ex.: "Guess What 2"), ano (2020 em diante), link (URL do Drive)
     modulo (cópia do livro, só pra registros antigos continuarem legíveis)
     anexadoPorId, anexadoPorNome, atualizadoEm

   notasAluno/{atividadeId_nomeDoAluno}   (cópia "por aluno" de cada nota
                                de "atividades", igual o padrão de
                                presencasAluno — é o que o boletim do
                                aluno/responsável lê, sem precisar de
                                acesso à turma inteira)
     alunoKey, alunoNome, escolaId, turmaId, turmaNome, disciplina
     bimestre: 1 | 2
     atividadeId, atividadeNome, nota: number
     professorId, professorNome, atualizadoEm
     — a média do bimestre é a média das notas de todas as atividades da
       disciplina naquele bimestre; a média final do semestre é a média
       simples entre o 1º e o 2º bimestre (só calculada quando os dois
       já têm nota lançada).

   boletinsIngles/{turmaId_nomeDoAluno}   (Report Card de Inglês — um por aluno por
                                turma; preenchido pelo professor ou pela secretaria e
                                lido pelo aluno/responsável via alunoKey)
     alunoKey, alunoNome, escolaId, turmaId, turmaNome, professorId
     livro, grupo, professorNome        // "Book", "Group" e "Teacher's Name" do boletim
     sem1, sem2: { fluenciaOral, fluenciaAuditiva, fluenciaEscrita, tarefa,
                   participacao, presenca }   // cada um: "perfect" | "good" | "try" | ""
     extra: { extraGrades, practiceTests, total }   // number (0–100) | null
     feedback: string
     atualizadoEm, atualizadoPorId, atualizadoPorNome

   avaliacoesInstitucionais/{periodo_uid_nomeDoAluno}   (questionário sobre o Educa+ —
                                uma resposta por pessoa, por aluno e por semestre;
                                periodo no formato "2026-S2")
     periodo, escolaId, autorId, autorRole: "aluno" | "responsavel", alunoKey, curso
     respostas: { [perguntaId]: 1..5 }   // perguntas em avaliacoes.js
     comentario: string
     criadoEm, atualizadoEm

   avaliacaoInstConfig/{escolaId}   (configuração da avaliação institucional da
                                unidade — a secretaria personaliza as perguntas
                                e libera/bloqueia novas respostas quando quiser;
                                sem documento, vale o padrão de avaliacoes.js)
     ativo: boolean            // false = bloqueada (ninguém consegue responder)
     perguntas: [{ id, texto }]
     atualizadoEm, atualizadoPorId

   solicitacoes/{id}   (avisos gerais da equipe pras famílias — ver solicitacoes.js)
     escolaId, titulo, texto, para: "responsaveis" | "alunos" | "todos"
     acao: "" | "contratos" | "ficha" | "financeiro", prazo: "AAAA-MM-DD" | ""
     urgente, ativa: boolean, criadoPorId, criadoPorNome, criadoEm, atualizadoEm

   eventosCalendario/{id}   (avisos e lembretes criados pelo professor OU
                              itens do calendário da secretaria — os dois
                              tipos moram na mesma coleção, diferenciados
                              pelo campo "escopo")
     -- criado pelo professor (escopo ausente, vale só pra turma/aluno) --
     tipo: "aviso" | "lembrete"
     titulo, descricao, data ("AAAA-MM-DD")
     alvo: "turma" | "aluno"        // turma inteira ou um aluno só
     paraQuem: "todos" | "responsaveis" | "alunos"
     turmaId, turmaNome, disciplina, alunoNome (só quando alvo == "aluno"), escolaId
     destinatarios: string[]   // chaveAluno de cada aluno que deve ver (consulta: array-contains)
     professorId, professorNome, criadoEm

     -- criado pela secretaria (escopo == "escola", vale pra toda a unidade) --
     escopo: "escola"
     tipo: "sem_aula" | "prova" | "atividade" | "aviso" | "outro"  (ver TIPOS_INSTITUICAO em calendario.js)
     titulo, descricao, data ("AAAA-MM-DD"), escolaId
     cursos: string[] | null   // null = vale pra escola inteira (padrão);
                                // array = só pros cursos listados (ex.: um
                                // feriado que não vale pra Recreação). Ver
                                // destinatariosDaEscola/destinatariosProfessoresDaEscola.
     destinatarios: string[]              // chaveAluno de todo aluno da escola que está em algum curso incluído
     destinatariosProfessores: string[]   // uid de todo professor que dá aula em algum curso incluído
     criadoPorId, criadoPorNome, criadoEm
     origemSeed?: true   // marca os itens trazidos do botão "Importar calendário da SEED"
   ================================================================== */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  getDocs,
  arrayUnion,
  arrayRemove,
  deleteField,
  writeBatch,
  runTransaction,
  onSnapshot,
  addDoc,
  orderBy,
  limit,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js";
import { firebaseConfig } from "../infra/firebase-config.js";
import { criarHorarios } from "../features/ensino/horarios/horarios.js";
import { CHAMADA_PRAZO_DIAS, CHAMADA_PENDENCIAS_INICIO, diasDesdeAula, dentroDoPrazoProfessor, inicioPendenciasDaTurma, contaComoPendencia, dataBr, professorDaTurmaNaData } from "../features/ensino/chamada-regras.js";   // prazo da chamada, início das pendências e transferência
import { criarConteudos } from "../features/ensino/conteudos/conteudos.js";
import { criarRelatorios } from "../features/ensino/relatorios/relatorios.js";
import { criarSuporte } from "../features/comunicacao/suporte/suporte.js";
import { criarEdubug } from "../features/comunicacao/edubug/edubug.js";   // Edubug: assistente virtual (pop-up)
import { criarInicio } from "../features/comunicacao/inicio/inicio.js";
import { criarSolicitacoes } from "../features/comunicacao/solicitacoes/solicitacoes.js";
import { criarAlunos } from "../features/alunos/alunos.js";
import { criarFamilia } from "../features/familia/familia.js";
import { criarFinanceiro } from "../features/financeiro/financeiro.js";
import { criarCursos, normalizarCatalogo, cursosAtivosDoCatalogo, modalidadesAtivasDoCatalogo, tituloDoCurso } from "../features/gestao/cursos/cursos.js";
import { criarDev } from "../features/gestao/dev/dev.js";
import {
  contratoEstadoInicial,
  contratoModal,
  contratoRecalcular,
  contratoMeses,
  contratoDataPlausivel,
  contratoAplicarEmpresa,
  contratoValidar,
  contratoSugerirAcessos,
  contratoPrecisaLoginAluno,
  contratoNomesAlunos,
  contratoTemSegundoAluno,
  contratoPrimeiraParcelaPaga,
  abrirContratoParaImpressao,
  contratoBackupPacote,
  variantesDeEmail,
  escolherEmailLivre,
  senhaProvisoria,
  DOMINIO_ALUNO,
  DOMINIO_RESPONSAVEL,
  interpretarContratoTexto,
  importarContratosModal,
  importContratosChipHtml,
  importContratosChipInfo,
  contratosSubnavHtml,
  matriculaSituacao,
  renovacaoEstadoInicial,
  renovacaoMeses,
  renovacaoRecalcular,
  renovacaoValidar,
  renovacaoParcelas,
  renovacaoModal,
  renovacaoAplicarBase,
  renovacaoSetCampo,
  contratoDeRenovacao,
  numeroLimpo,
} from "../features/gestao/contratos/contratos.js";
import {
  nomeSeguro,
  nomeArquivoContrato,
  htmlParaPdfFile,
  guardarCopiaLocal,
  resumoCopiaLocal,
  pastaSuportada,
  escolherPasta,
  removerPasta,
  prepararPasta,
  resumoLocal,
  exportarTudoParaPasta,
  listarCopiasLocais,
  baixarCopiaLocal,
} from "../features/gestao/contratos/contratos-local.js";
import {
  calendarioHtml,
  eventoFormModalHtml,
  eventoInstituicaoFormModalHtml,
  importarSeedModalHtml,
  TIPOS_INSTITUICAO,
  montarDias,
  chaveAluno,
  slugNome,
  hojeISO,
  dataValida,
  dataExtenso,
} from "../features/ensino/calendario/calendario.js";
import {
  avalNovoEstado,
  ehAlunoDeIngles,
  CRITERIOS_BOLETIM,
  NIVEIS_BOLETIM,
  FEEDBACK_PADRAO,
  boletimFormVazio,
  boletimParaForm,
  formParaBoletim,
  validarBoletimForm,
  boletimHtml,
  abrirBoletimParaImpressao,
  avalSubAbasHtml,
  periodoAtual,
  validarAvaliacaoInstitucional,
  respostasLimpas,
  avaliacaoInstitucionalHtml,
  resultadosInstitucionaisHtml,
  avalConfigPadrao,
  avalConfigDeDocumento,
  novoIdPergunta,
  validarConfigPerguntas,
  avalConfigInstitucionalHtml,
} from "../features/ensino/avaliacoes/avaliacoes.js";

/* Datas do calendário oficial da SEED-PR pra 2026 (Anexo da Resolução
   6.494/2025 - GS/SEED), usadas no botão "Importar calendário da SEED" da
   aba Calendário da secretaria. Só os itens que vêm escritos por extenso
   no documento (feriados, observações numeradas e início/fim de cada
   trimestre) — os dias de recesso/estudo-planejamento que só aparecem
   coloridos no PDF (sem a data escrita ao lado) não entraram aqui pra não
   arriscar errar a data; lance-os à mão pela tela se precisar. As datas
   exatas da Prova Paraná (maio e setembro) também não estão aqui porque o
   documento não informa o dia. */
const CALENDARIO_SEED_PR_2026 = [
  { data: "2026-01-01", tipo: "sem_aula", titulo: "Feriado — Ano Novo" },
  { data: "2026-02-05", tipo: "aviso", titulo: "Início do 1º trimestre" },
  { data: "2026-03-16", tipo: "aviso", titulo: "Semana de combate à violência contra a mulher", descricao: "De 16 a 20/03. Lei Nº 14.164/2021." },
  { data: "2026-04-03", tipo: "sem_aula", titulo: "Feriado — Paixão (Sexta-feira Santa)" },
  { data: "2026-04-05", tipo: "sem_aula", titulo: "Feriado — Páscoa" },
  { data: "2026-04-21", tipo: "sem_aula", titulo: "Feriado — Tiradentes" },
  { data: "2026-05-01", tipo: "sem_aula", titulo: "Feriado — Dia do Trabalho" },
  { data: "2026-05-14", tipo: "aviso", titulo: "Fim do 1º trimestre" },
  { data: "2026-05-18", tipo: "aviso", titulo: "Início do 2º trimestre" },
  { data: "2026-06-04", tipo: "sem_aula", titulo: "Feriado — Corpus Christi" },
  { data: "2026-08-07", tipo: "aviso", titulo: "Dia do Funcionário de Escola" },
  { data: "2026-08-11", tipo: "aviso", titulo: "Dia do Estudante" },
  { data: "2026-09-04", tipo: "aviso", titulo: "Fim do 2º trimestre" },
  { data: "2026-09-07", tipo: "sem_aula", titulo: "Feriado — Independência" },
  { data: "2026-09-08", tipo: "aviso", titulo: "Início do 3º trimestre" },
  { data: "2026-10-12", tipo: "sem_aula", titulo: "Feriado — N. Sra. Aparecida" },
  { data: "2026-10-13", tipo: "aviso", titulo: "Dia do Professor (antecipado) / Dia Internacional p/ Redução do Risco e Desastre" },
  { data: "2026-10-28", tipo: "aviso", titulo: "Dia do Servidor Público" },
  { data: "2026-11-02", tipo: "sem_aula", titulo: "Feriado — Finados" },
  { data: "2026-11-15", tipo: "sem_aula", titulo: "Feriado — Proclamação da República" },
  { data: "2026-11-20", tipo: "sem_aula", titulo: "Feriado — Zumbi e Consciência Negra" },
  { data: "2026-12-18", tipo: "aviso", titulo: "Fim do 3º trimestre" },
  { data: "2026-12-25", tipo: "sem_aula", titulo: "Feriado — Natal" },
];

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
// Algumas redes (Wi-Fi de escola/empresa, certos antivírus/VPN) bloqueiam o
// canal de conexão padrão do Firestore e geram o erro "client is offline"
// mesmo com internet normal. Forçar long-polling resolve isso.
const db = initializeFirestore(firebaseApp, {
  experimentalAutoDetectLongPolling: true,
  useFetchStreams: false,
});

/* ------------------------------------------------------------------
   App secundário do Firebase, usado SÓ para criar login (e-mail/senha)
   de aluno/responsável/professor/equipe pela tela de Gestão.
   Motivo: createUserWithEmailAndPassword loga automaticamente com o
   usuário recém-criado. Se usássemos o "auth" principal, a instituição
   seria deslogada e o novo usuário assumiria a sessão. Criando num app
   Firebase separado (com seu próprio Auth), a sessão da instituição no
   app principal não é afetada.
   ------------------------------------------------------------------ */
const secondaryApp = initializeApp(firebaseConfig, "secondary-user-creation");
const secondaryAuth = getAuth(secondaryApp);

/* ------------------------------------------------------------------
   Funções administrativas (Cloud Functions com o Admin SDK).
   O SDK do navegador NÃO consegue trocar a senha nem apagar o login de
   OUTRA pessoa — só da conta que está logada no momento. Para a Gestão
   poder definir a senha de um aluno/professor/responsável na hora (e
   apagar o login de vez), existe um par de Cloud Functions no projeto
   (veja BACKEND-ADMIN.md, com o código pronto pra publicar).

   Sem essas funções publicadas, "Senhas & acessos" mostra o aviso pra
   publicar (BACKEND-ADMIN.md) em vez de travar — mas trocar a senha de
   outra pessoa depende delas de verdade, não tem plano B por e-mail
   aqui (a equipe até troca a própria senha sem backend, em "Meu
   perfil", porque aí é a própria conta logada).

   Se você publicar as funções em outra região, troque só a linha abaixo.
   ------------------------------------------------------------------ */
const REGIAO_FUNCOES = "us-central1";
let _funcoes = null;
function funcoesAdmin(){
  if(!_funcoes) _funcoes = getFunctions(firebaseApp, REGIAO_FUNCOES);
  return _funcoes;
}

/* Chama uma Cloud Function do Admin SDK. Devolve sempre um erro com
   `code` do Firebase pra quem chamou decidir a mensagem. */
async function chamarFuncaoAdmin(nome, dados){
  const fn = httpsCallable(funcoesAdmin(), nome);
  const resposta = await fn(dados);
  return resposta.data;
}

/* Traduz o erro de uma Cloud Function pra uma frase que a secretaria
   entenda — em especial o caso "ainda não publiquei o backend". */
function mensagemErroAdmin(err){
  const code = err?.code || "";
  if(code === "functions/not-found" || code === "functions/unavailable" || code === "functions/internal"){
    return "A função de administração ainda não está publicada no Firebase — sem ela, não dá pra trocar a senha de outra pessoa por aqui. Publique as Cloud Functions (passo a passo em BACKEND-ADMIN.md) e tente de novo.";
  }
  if(code === "functions/permission-denied") return "Seu usuário não tem permissão para essa ação administrativa.";
  if(code === "functions/unauthenticated") return "Sua sessão expirou. Saia e entre de novo.";
  if(code === "functions/invalid-argument") return err?.message || "Dados inválidos para essa ação.";
  return `Não foi possível concluir agora${code ? ` (${code})` : ""}. Tente de novo.`;
}

/* Define a senha de OUTRO usuário (precisa da Cloud Function publicada). */
async function definirSenhaDeOutroUsuario(uid, senha){
  return chamarFuncaoAdmin("definirSenhaUsuario", { uid, senha });
}

/* Apaga o login (Firebase Authentication) de outro usuário. Também
   depende da Cloud Function; quando ela não existe, o cadastro no
   Firestore é apagado mesmo assim e o login fica órfão (sem dados, a
   pessoa entra e não vê nada) até ser removido pelo Console. */
async function excluirLoginDeOutroUsuario(uid){
  return chamarFuncaoAdmin("excluirUsuarioAuth", { uid });
}

/* ================================================================== */
/* Icons (tiny inline SVGs)                                             */
/* ================================================================== */
const ICONS = {
  cap: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10 12 5 2 10l10 5 10-5Z"/><path d="M6 12v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5"/></svg>`,
  home: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11.5 12 4l9 7.5"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></svg>`,
  clipboard: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="18" rx="2"/><path d="M9 4V2h6v2"/><path d="m9 13 2 2 4-4"/></svg>`,
  wallet: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h3v-4Z"/></svg>`,
  megaphone: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 11 18-5v12L3 13v-2Z"/><path d="M11.6 16.8 13 22h-3l-1.6-5.4"/></svg>`,
  users: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  logout: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>`,
  chevronRight: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`,
  chevronLeft: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`,
  building: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 22V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v18"/><path d="M6 12H4a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h2"/><path d="M18 9h2a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-2"/><path d="M10 6h1M13 6h1M10 10h1M13 10h1M10 14h1M13 14h1M10 18h1M13 18h1"/></svg>`,
  user: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M6 21v-1a6 6 0 0 1 12 0v1"/></svg>`,
  users2: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  pin: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`,
  pinSmall: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`,
  check: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m20 6-11 11-5-5"/></svg>`,
  warn: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18a1 1 0 0 0 .9 1.5h18.6a1 1 0 0 0 .9-1.5L13.7 3.9a1 1 0 0 0-1.7 0Z"/><path d="M12 9v4M12 17h.01"/></svg>`,
  clock: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>`,
  search: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>`,
  trendUp: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="m3 17 6-6 4 4 8-8"/><path d="M17 7h4v4"/></svg>`,
  trendDown: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="m3 7 6 6 4-4 8 8"/><path d="M17 17h4v-4"/></svg>`,
  menu: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>`,
  close: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>`,
  trash: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>`,
  pencil: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  spinner: `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2a10 10 0 0 1 10 10"/></svg>`,
  book: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/></svg>`,
  chart: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><rect x="7" y="12" width="3" height="6"/><rect x="12.5" y="8" width="3" height="10"/><rect x="18" y="5" width="3" height="13"/></svg>`,
  upload: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M5 16v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/></svg>`,
  key: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 8.8-8.8"/><path d="m17 6 2.5 2.5"/><path d="m14.5 8.5 2.5 2.5"/></svg>`,
  shield: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/></svg>`,
  lifebuoy: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/><path d="m5.6 5.6 3.9 3.9M14.5 14.5l3.9 3.9M18.4 5.6l-3.9 3.9M9.5 14.5l-3.9 3.9"/></svg>`,
  cake: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21h16v-6a3 3 0 0 0-3-3H7a3 3 0 0 0-3 3v6Z"/><path d="M4 16c1.5 1.2 3 1.2 4.5 0S11.5 14.8 13 16s3 1.2 4.5 0"/><path d="M12 8V5"/><path d="M12 3.5c.7.6.7 1.4 0 1.5-.7-.1-.7-.9 0-1.5Z"/><path d="M8 9V6.5M16 9V6.5"/></svg>`,
  calendar: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
  fileText: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M9 13h6M9 17h6"/></svg>`,
  award: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="6"/><path d="m9 13.5-1.5 7L12 18l4.5 2.5-1.5-7"/></svg>`,
  star: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  // Aba Horários: reposição, aula experimental, lembrete, anotação, nova turma
  repor: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/></svg>`,
  experimental: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="4"/><path d="M2 21v-1a6 6 0 0 1 9.5-4.9"/><path d="M18 13l1 2.6 2.6 1-2.6 1L18 20.2l-1-2.6-2.6-1 2.6-1Z"/></svg>`,
  bell: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>`,
  note: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z"/><path d="M15 3v6h6"/><path d="M7 13h8"/><path d="M7 17h5"/></svg>`,
  plus: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>`,
  userOne: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M5 21v-1a7 7 0 0 1 14 0v1"/></svg>`,
  phone: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z"/></svg>`,
  horarios: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>`,
};

/* Contatos de WhatsApp da secretaria, por unidade. Ajuste os números aqui
   se eles mudarem — não precisa mexer em mais nenhum lugar do código. */
const SECRETARIA_WHATSAPP = [
  { id: "salto", nome: "Escola Salto do Lontra", numero: "46999318578", foto: "imgs/secretaria-salto.jpg" },
  { id: "prata", nome: "Escola Nova Prata do Iguaçu", numero: "4699274677", foto: "imgs/secretaria-prata.jpg" },
];

/* ------------------------------------------------------------------
   IDALUNO — código sequencial (0001, 0002, ...) só pra identificar o
   aluno mais fácil (ex.: dois alunos com o mesmo nome). Não substitui
   nada do que já existe (turmas, presença, notas etc. continuam
   funcionando do jeito que já funcionavam, por nome) — é só um campo
   novo, gravado em alunos/{id}.idAluno.

   O número vem de um contador único em contadores/alunos (campo
   "ultimo"), incrementado dentro de uma transação pra dois cadastros
   feitos ao mesmo tempo não saírem com o mesmo número. Pra isso
   funcionar, a regra de segurança do Firestore precisa liberar
   leitura E escrita em "contadores/alunos" pra quem tem role
   "instituicao" (do jeito que já libera escrita em "alunos").
   ------------------------------------------------------------------ */
async function proximoIdAluno(){
  const ref = doc(db, "contadores", "alunos");
  const proximo = await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const atual = snap.exists() ? Number(snap.data().ultimo) || 0 : 0;
    const novo = atual + 1;
    tx.set(ref, { ultimo: novo }, { merge: true });
    return novo;
  });
  return String(proximo).padStart(4, "0");
}

/* ------------------------------------------------------------------
   Fotos por categoria: todo menino usa a mesma foto, toda menina usa
   outra, cada professor(a) usa a foto do seu gênero, e cada secretaria
   por unidade usa sua própria imagem. Todos os responsáveis usam a
   mesma foto (imgs/responsavel.jpg). */
const FOTO_PADRAO = {
  alunoMenino: "imgs/aluno-menino.jpg",
  alunoMenina: "imgs/aluno-menina.jpg",
  professor: "imgs/professor.jpg",
  professora: "imgs/professora.jpg",
  responsavel: "imgs/responsavel.jpg",
};

function fotoDoAluno(aluno){
  if(aluno?.sexo === "feminino") return FOTO_PADRAO.alunoMenina;
  if(aluno?.sexo === "masculino") return FOTO_PADRAO.alunoMenino;
  return "";   // sexo ainda não informado — cai no avatar com iniciais
}

function fotoDoProfessor(professor){
  if(professor?.sexo === "feminino") return FOTO_PADRAO.professora;
  if(professor?.sexo === "masculino") return FOTO_PADRAO.professor;
  return "";
}

/* Monta o avatar: foto de verdade quando tem uma definida pro caso, ou
   as iniciais (como já era) quando ainda não dá pra saber a foto certa. */
function avatarHtml(fotoUrl, iniciaisFallback, extraClasse){
  const classeExtra = extraClasse ? ` ${extraClasse}` : "";
  if(fotoUrl){
    return `<img class="avatar-foto${classeExtra}" src="${escapeHtml(fotoUrl)}" alt="" />`;
  }
  return `<span class="student-avatar${classeExtra}">${escapeHtml(iniciaisFallback || "?")}</span>`;
}

/* Contato do suporte técnico (quem cuida do sistema), mostrado na aba
   "Meu perfil" da EQUIPE — que é a própria secretaria e portanto não
   precisa de um botão "falar com a secretaria". Ajuste aqui. */
const SUPORTE_TECNICO = {
  nome: "Suporte do Educa+",
  whatsapp: "46999711937",
  email: "dev.neresdalton@gmail.com",
};

/* Mensagem que o responsável manda pra secretaria pedindo o certificado
   do filho, na aba "Certificados". Ajuste o texto aqui. */
const MENSAGEM_CERTIFICADO = {
  solicitar: (nomeAluno, turma) =>
    `Olá! Gostaria de solicitar o certificado do(a) aluno(a) ${nomeAluno}${turma ? ` (${turma})` : ""}, por favor.`,
};

/* Mensagens de parabéns da aba "Aniversários". A secretaria pode
   personalizar (botão "Personalizar mensagem"); o texto fica salvo por
   unidade em mensagensAniversario/{escolaId}. Se não houver texto salvo,
   vale o padrão abaixo.
   Variáveis: {nome} = primeiro nome de quem recebe · {aluno} = nome do
   aluno (na mensagem ao responsável) · {idade} = idade que completa. */
const TEMPLATES_ANIVERSARIO_PADRAO = {
  aluno: "Feliz aniversário, {nome}! 🎉\n\nToda a equipe do Educa+ Centro Educacional deseja um dia muito especial pra você. Conte sempre com a gente!",
  responsavel: "Olá, {nome}! 🎉\n\nHoje é aniversário do(a) {aluno}! A equipe do Educa+ Centro Educacional deseja muitas felicidades e pede que dê os parabéns por nós.",
  professor: "Parabéns, {nome}! 🎉\n\nToda a equipe do Educa+ Centro Educacional deseja um dia muito especial, com muita saúde e alegria. Obrigado(a) por fazer parte da nossa escola! 💙",
};
const TIPOS_MSG_ANIVERSARIO = [
  { key: "aluno", titulo: "Para o aluno", dica: "Enviada ao WhatsApp do próprio aluno. Variáveis: {nome} e {idade}." },
  { key: "responsavel", titulo: "Para o responsável", dica: "Enviada quando o aluno não tem WhatsApp. Variáveis: {nome} (do responsável), {aluno} e {idade}." },
  { key: "professor", titulo: "Para o professor", dica: "Variáveis: {nome} e {idade}." },
];

function textoAniversario(tipo, vars){
  const salvo = state.aniversarioMsgs && typeof state.aniversarioMsgs[tipo] === "string" ? state.aniversarioMsgs[tipo].trim() : "";
  const modelo = salvo || TEMPLATES_ANIVERSARIO_PADRAO[tipo];
  return modelo.replace(/\{(nome|aluno|idade)\}/g, (_m, k) => (vars && vars[k] != null ? String(vars[k]) : ""));
}

async function carregarMensagensAniversario(escolaId){
  if(!escolaId) return;
  state.aniversarioMsgsEscolaId = escolaId;
  try {
    const snap = await getDoc(doc(db, "mensagensAniversario", escolaId));
    state.aniversarioMsgs = snap.exists() ? snap.data() : {};
  } catch(err){
    console.error("Mensagens de aniversário não carregadas (usando o padrão):", err?.code);
    state.aniversarioMsgs = {};
  }
  render();
}

/* ---- Cartão com a logo da escola (imagem PNG gerada no navegador) ---- */
const LOGO_ESCOLA_SRC = "imgs/logoeduca.jpeg";
let _logoEscolaPromise = null;
function carregarLogoEscola(){
  if(!_logoEscolaPromise){
    _logoEscolaPromise = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = LOGO_ESCOLA_SRC;
    });
  }
  return _logoEscolaPromise;
}

async function gerarCartaoAniversario(nome, tipo){
  const W = 1080, H = 1080;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  const INK = "#122032", OURO = "#C9A24A";

  const fundo = ctx.createLinearGradient(0, 0, 0, H);
  fundo.addColorStop(0, "#FFFDF7");
  fundo.addColorStop(1, "#F6EBD0");
  ctx.fillStyle = fundo; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = OURO; ctx.lineWidth = 10; ctx.strokeRect(36, 36, W - 72, H - 72);
  ctx.lineWidth = 2; ctx.strokeRect(58, 58, W - 116, H - 116);

  const logo = await carregarLogoEscola();
  let y = 120;
  if(logo){
    const alvoW = 420;
    const alvoH = alvoW * (logo.naturalHeight / logo.naturalWidth);
    const alturaMax = 300;
    const esc = alvoH > alturaMax ? alturaMax / alvoH : 1;
    const w = alvoW * esc, h = alvoH * esc;
    ctx.drawImage(logo, (W - w) / 2, y, w, h);
    y += h + 50;
  } else {
    y += 120;
  }

  ctx.textAlign = "center";
  ctx.fillStyle = OURO;
  ctx.font = "700 40px 'Helvetica Neue', Arial, sans-serif";
  ctx.fillText("🎉  " + (tipo === "aluno" ? "FELIZ ANIVERSÁRIO" : "PARABÉNS") + "  🎉", W / 2, y + 40);

  // nome: reduz a fonte até caber
  let tamanho = 120;
  ctx.fillStyle = INK;
  do {
    ctx.font = `700 ${tamanho}px Georgia, 'Times New Roman', serif`;
    tamanho -= 4;
  } while(ctx.measureText(nome).width > W - 200 && tamanho > 40);
  ctx.fillText(nome, W / 2, y + 190);

  ctx.fillStyle = "#4A5A6E";
  ctx.font = "400 38px 'Helvetica Neue', Arial, sans-serif";
  ctx.fillText("Muita saúde, alegria e conquistas!", W / 2, y + 270);
  ctx.fillStyle = INK;
  ctx.font = "700 34px 'Helvetica Neue', Arial, sans-serif";
  ctx.fillText("Educa+ Centro Educacional", W / 2, H - 110);

  return await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

const ehCelular = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");

async function enviarParabensComLogo({ numero, texto, nome, tipo }){
  state.aniversarioAviso = "";
  const linkWhats = whatsappLinkComTexto(numero, texto);
  const nomeArquivo = `parabens-${String(nome || "aniversariante").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-")}.png`;

  // Celular: abre a folha de compartilhar do sistema com imagem + texto
  // (a pessoa escolhe o WhatsApp e o contato).
  if(ehCelular() && navigator.canShare && navigator.share){
    try {
      const blob = await gerarCartaoAniversario(nome, tipo);
      const arquivo = new File([blob], nomeArquivo, { type: "image/png" });
      if(navigator.canShare({ files: [arquivo] })){
        await navigator.share({ files: [arquivo], text: texto });
        return;
      }
    } catch(err){
      if(err && err.name === "AbortError") return;   // pessoa cancelou
      console.error("Compartilhar cartão falhou:", err);
    }
    window.open(linkWhats, "_blank", "noopener");
    state.aniversarioAviso = "Não deu para anexar a logo neste aparelho — abri o WhatsApp só com o texto.";
    render();
    return;
  }

  // Computador: copia o cartão para a área de transferência e abre a
  // conversa já com o texto; é só colar (Ctrl+V) e enviar. Se o navegador
  // não deixar copiar imagem, baixa o arquivo.
  const janela = window.open("about:blank", "_blank");
  const blobPromise = gerarCartaoAniversario(nome, tipo);
  let copiou = false;
  try {
    if(navigator.clipboard && window.ClipboardItem){
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blobPromise })]);
      copiou = true;
    }
  } catch(_e){ copiou = false; }
  if(!copiou){
    try {
      const blob = await blobPromise;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = nomeArquivo;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch(_e){ /* segue só com o texto */ }
  }
  if(janela) janela.location.href = linkWhats; else window.open(linkWhats, "_blank", "noopener");
  state.aniversarioAviso = copiou
    ? "Cartão com a logo copiado! Na conversa do WhatsApp, cole com Ctrl+V (a mensagem já está escrita) e envie."
    : "Cartão com a logo baixado. Na conversa do WhatsApp, anexe a imagem baixada (a mensagem já está escrita).";
  render();
}

/* Link do WhatsApp já com a mensagem escrita, pronta pra secretaria só
   conferir e apertar enviar. */
/* No computador, o link wa.me costuma abrir o aplicativo WhatsApp Desktop, que
   troca os emojis por símbolos estranhos (ex.: "ðŸŽ‰"). Abrindo direto o
   WhatsApp Web, o texto chega certo. No celular, o wa.me funciona bem. */
function whatsappLinkComTexto(numero, texto){
  const t = encodeURIComponent(texto);
  if(ehCelular()) return `${whatsappLink(numero)}?text=${t}`;
  const digits = String(numero || "").replace(/\D/g, "");
  const comDdi = !digits ? "" : (digits.startsWith("55") ? digits : `55${digits}`);
  return `https://web.whatsapp.com/send?${comDdi ? `phone=${comDdi}&` : ""}text=${t}`;
}

/* Um contato só vale como WhatsApp se tiver cara de telefone (DDD +
   número). E-mail ou campo vazio caem fora. */
function telefoneValido(contato){
  const digits = String(contato || "").replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 13 ? digits : "";
}

function primeiroNome(nome){
  return String(nome || "").trim().split(/\s+/)[0] || "";
}

function whatsappLink(numero){
  const digits = String(numero).replace(/\D/g, "");
  const comDdi = digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${comDdi}`;
}

/* Assinatura eletrônica pelo gov.br (Assinador do ITI). É gratuita; a conta
   gov.br da pessoa precisa ser nível prata ou ouro. O Assinador não aceita
   link com o documento já carregado — a pessoa entra, sobe o PDF e assina. */
const GOVBR_ASSINADOR_URL = "https://assinador.iti.br/";

/* Quantos dias o responsável tem pra assinar, contados do envio. */
const PRAZO_ASSINATURA_DIAS = 7;

function somarDiasISO(iso, dias){
  const [a, m, d] = iso.split("-").map(Number);
  const dt = new Date(a, m - 1, d + dias);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

/* Dias entre hoje e a data (negativo = já passou). null se não houver data. */
function diasAteISO(iso){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return null;
  const [a, m, d] = iso.split("-").map(Number);
  const [ha, hm, hd] = dataDeHojeISO().split("-").map(Number);
  return Math.round((Date.UTC(a, m - 1, d) - Date.UTC(ha, hm - 1, hd)) / 86400000);
}

function prazoPadraoAssinatura(){
  return somarDiasISO(dataDeHojeISO(), PRAZO_ASSINATURA_DIAS);
}

/* Mensagem que acompanha o contrato enviado pra assinatura. Edite aqui. */
const MENSAGEM_CONTRATO = {
  paraAssinatura: (primeiroNomeQuemAssina, nomeAluno, prazoISO) =>
    `Olá${primeiroNomeQuemAssina ? `, ${primeiroNomeQuemAssina}` : ""}! Tudo bem?\n\nSegue o contrato de prestação de serviços do(a) ${nomeAluno} no Educa+ Centro Educacional, em PDF, para assinatura.\n\n⏰ Prazo para assinar: até ${formatarDataBr(prazoISO)}.\n\n✍️ Como assinar pelo gov.br (gratuito, uns 5 minutos):\n1️⃣ Acesse ${GOVBR_ASSINADOR_URL} e entre com a sua conta gov.br (nível prata ou ouro)\n2️⃣ Envie o PDF do contrato e assine\n3️⃣ Baixe o PDF assinado e devolva por aqui mesmo\n\nSe preferir, pode imprimir, assinar à mão e mandar uma foto legível. O contrato também fica na aba Contratos do app: ${linkDoApp()}\n\nQualquer dúvida, é só chamar!`,
  assinadoDevolvido: (nomeAluno) =>
    `Olá! Segue em anexo o contrato assinado do(a) ${nomeAluno}.`,
};

/* Endereço do app que vai na mensagem de acesso. Deixe vazio pra usar o
   endereço em que a secretaria está usando o sistema agora; se ela às
   vezes abre por um endereço de teste, preencha aqui com o endereço
   público (ex.: "https://app.educamais.com.br/"). */
const URL_DO_APP = "";

function linkDoApp(){
  return URL_DO_APP || `${window.location.origin}${window.location.pathname.replace(/index\.html$/, "")}`;
}

/* Mensagem com o link do app + login + senha provisória. Edite aqui. */
const MENSAGEM_ACESSO = {
  paraResponsavel: (primeiroNomeResp, nomeAluno, link, login, senha) =>
    `Olá, ${primeiroNomeResp}! Tudo bem?\n\nSeguem os dados de acesso ao app do Educa+ Centro Educacional para acompanhar o(a) ${nomeAluno}:\n\n📲 Acesse: ${link}\n👤 Login: ${login}\n🔑 Senha: ${senha}\n\nGuarde esta mensagem. Se esquecer a senha, é só pedir à secretaria. Qualquer dúvida, é só chamar!`,
  paraAluno: (primeiroNomeAluno, link, login, senha) =>
    `Olá, ${primeiroNomeAluno}! Tudo bem?\n\nSeguem seus dados de acesso ao app do Educa+ Centro Educacional:\n\n📲 Acesse: ${link}\n👤 Login: ${login}\n🔑 Senha: ${senha}\n\nGuarde esta mensagem. Se esquecer a senha, é só pedir à secretaria. Qualquer dúvida, é só chamar!`,
};

/* Abre o WhatsApp já na conversa da pessoa, com a mensagem de acesso
   escrita. Precisa ser chamada direto de um clique. Devolve false se não
   há número válido ou acesso pra enviar. */
function abrirWhatsappDeAcesso({ ehResponsavel, acesso, nomeAluno, nomeDestino, contato }){
  const numero = telefoneValido(contato);
  if(!numero || !acesso) return false;
  const texto = ehResponsavel
    ? MENSAGEM_ACESSO.paraResponsavel(primeiroNome(nomeDestino), nomeAluno, linkDoApp(), acesso.email, acesso.senha)
    : MENSAGEM_ACESSO.paraAluno(primeiroNome(nomeDestino), linkDoApp(), acesso.email, acesso.senha);
  window.open(whatsappLinkComTexto(numero, texto), "_blank", "noopener");
  return true;
}

/* Manda o contrato em PDF pra assinatura pelo WhatsApp.
   O link "wa.me" só leva texto — não anexa arquivo. Então:
   - no celular (e em navegadores que suportam), abre a folha de
     compartilhamento com o PDF já anexado e a mensagem escrita; a
     secretaria escolhe o contato do WhatsApp;
   - no computador, baixa o PDF e abre a conversa já com a mensagem, e a
     secretaria arrasta o PDF pra dentro da conversa.
   Precisa ser chamada direto de um clique (sem esperar nada antes),
   senão o navegador bloqueia o compartilhamento.
   Devolve: "compartilhado" | "cancelado" | "manual" | "sem-numero". */
async function enviarContratoParaAssinatura({ arquivo, alunoNome, respNome, numero, prazo }){
  const texto = MENSAGEM_CONTRATO.paraAssinatura(primeiroNome(respNome), alunoNome, prazo || prazoPadraoAssinatura());

  if(arquivo && typeof navigator.canShare === "function" && navigator.canShare({ files: [arquivo] })){
    try {
      await navigator.share({ files: [arquivo], text: texto });
      return "compartilhado";
    } catch(err){
      if(err?.name === "AbortError") return "cancelado";
      // qualquer outro tropeço: segue pro plano B
    }
  }

  if(arquivo){
    const url = URL.createObjectURL(arquivo);
    const a = document.createElement("a");
    a.href = url;
    a.download = arquivo.name || "contrato.pdf";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  if(!numero) return "sem-numero";
  window.open(whatsappLinkComTexto(numero, texto), "_blank", "noopener");
  return "manual";
}

function textoResultadoEnvio(resultado){
  if(resultado === "compartilhado") return "Enviado pela folha de compartilhamento.";
  if(resultado === "manual") return "PDF baixado e WhatsApp aberto — arraste (ou anexe) o PDF na conversa antes de enviar.";
  if(resultado === "sem-numero") return "Não há WhatsApp cadastrado pra quem assina. O PDF foi baixado — cadastre o número e envie manualmente.";
  return "";
}

/* Quem assina o contrato: o responsável; se o aluno é maior de idade
   (sem responsável), o próprio aluno. Devolve o nome e o número. */
function destinoDoContratoImportado(c){
  if(!c.semResponsavel && telefoneValido(c.contatoResp)) return { nome: c.respNome, numero: telefoneValido(c.contatoResp) };
  return { nome: c.semResponsavel ? c.alunoNome : c.respNome, numero: telefoneValido(c.contatoAluno) };
}

function destinoDoContratoDoAluno(aluno){
  const resp = (state.gestaoResponsaveis || [])
    .find(r => r.alunosIds.includes(aluno.id) && telefoneValido(r.contato));
  if(resp) return { nome: resp.nome, numero: telefoneValido(resp.contato) };
  const respSemTel = (state.gestaoResponsaveis || []).find(r => r.alunosIds.includes(aluno.id));
  return { nome: respSemTel?.nome || aluno.nome, numero: telefoneValido(aluno.contato) };
}

/* Manuais e materiais de apoio mostrados na página "Meu perfil" da equipe
   administrativa. É o CATÁLOGO do que deve ser produzido: cada item tem
   categoria, tipo, título e descrição. Enquanto o manual não existe, deixe
   url vazia ("") — o cartão aparece como "Em breve". Quando o material
   ficar pronto (PDF, vídeo, página...), é só colar o link em url e o
   cartão vira clicável. Não precisa mexer em mais nenhum lugar do código.

   tipo: "visual" (guia com imagens/prints) | "passo" (passo a passo) |
         "automatico" (o que o sistema faz sozinho) | "referencia" (consulta rápida) */
const MANUAIS_TIPOS = {
  visual: "Guia visual",
  passo: "Passo a passo",
  automatico: "Função automática",
  referencia: "Consulta rápida",
};

const MANUAIS_CATEGORIAS = [
  { key: "inicio", icon: "building", titulo: "Primeiros passos", descricao: "Para quem está começando a usar o Educa+." },
  { key: "cadastros", icon: "user", titulo: "Cadastros e acessos", descricao: "Criar pessoas, dar login, trocar senha e importar turmas." },
  { key: "rotina", icon: "calendar", titulo: "Turmas, alunos e calendário", descricao: "O dia a dia da secretaria com turmas, fichas e avisos." },
  { key: "horarios", icon: "horarios", titulo: "Horários e agenda", descricao: "Agenda de aulas, remarcações, lembretes para as turmas e anotações." },
  { key: "financeiro", icon: "wallet", titulo: "Financeiro", descricao: "Lançar cobranças, importar carnês e consultar boletos." },
  { key: "contratos", icon: "fileText", titulo: "Contratos", descricao: "Gerar, importar e acompanhar a assinatura." },
  { key: "pedagogico", icon: "cap", titulo: "Acompanhamento pedagógico", descricao: "Faltas, boletim, avaliações, certificados e aniversários." },
  { key: "perfis", icon: "users2", titulo: "Guias por perfil", descricao: "O que o professor e a família veem e fazem no app — para orientar por telefone.", descricaoProfessor: "Como o app funciona no seu dia a dia: chamada, conteúdos e notas." },
  { key: "automatico", icon: "clock", titulo: "O que o sistema faz sozinho", descricao: "Funções que rodam sem ninguém pedir — saber disso evita retrabalho." },
  { key: "ajuda", icon: "lifebuoy", titulo: "Quando algo dá errado", descricao: "Erros comuns e o que fazer em cada um." },
];

const MANUAIS_INSTITUICAO = [
  // ---- Primeiros passos
  { categoria: "inicio", tipo: "visual", titulo: "Tour pelo menu da equipe", descricao: "Mapa ilustrado de cada aba (Turmas, Calendário, Estatísticas, Financeiro, Alunos, Aniversários, Solicitações, Professores, Responsáveis, Contratos, Avaliações, Certificados, Gestão e Meu perfil) e para que cada uma serve.", url: "docs/manuais/primeiros-passos.html#tour" },
  { categoria: "inicio", tipo: "passo", titulo: "Entrar, trocar de unidade e sair", descricao: "Como fazer login, alternar entre Salto do Lontra e Nova Prata pelo selo da unidade no menu e sair da conta com segurança.", url: "docs/manuais/primeiros-passos.html#entrar" },
  { categoria: "inicio", tipo: "visual", titulo: "Como cada perfil enxerga o app", descricao: "Telas de aluno, responsável e professor ao lado da sua, para você saber exatamente o que a pessoa vê quando pede ajuda por telefone.", url: "docs/manuais/primeiros-passos.html#perfis" },
  { categoria: "inicio", tipo: "referencia", titulo: "Glossário do Educa+", descricao: "Curso, turma, IDALUNO, vínculo, competência, escopo do aviso, situação do contrato: os termos das telas em linguagem simples.", url: "docs/manuais/primeiros-passos.html#glossario" },

  // ---- Cadastros e acessos
  { categoria: "cadastros", tipo: "passo", titulo: "Cadastrar um aluno", descricao: "Curso, menino/menina (define a foto), contato, e-mail e senha provisória — e onde aparece o IDALUNO gerado.", url: "docs/manuais/cadastros.html#aluno" },
  { categoria: "cadastros", tipo: "passo", titulo: "Cadastrar responsável e vincular aos filhos", descricao: "Escolher os alunos, dar login ao responsável e ajustar os vínculos depois na aba Responsáveis.", url: "docs/manuais/cadastros.html#responsavel" },
  { categoria: "cadastros", tipo: "passo", titulo: "Cadastrar e editar professor", descricao: "Unidades, disciplinas, homem/mulher (foto), e-mail e senha; como editar depois e o que muda nas listas.", url: "docs/manuais/cadastros.html#professor" },
  { categoria: "cadastros", tipo: "passo", titulo: "Cadastrar outra pessoa da equipe", descricao: "Criar login administrativo para a unidade e o que esse acesso permite fazer.", url: "docs/manuais/cadastros.html#equipe" },
  { categoria: "cadastros", tipo: "passo", titulo: "Senhas & acessos: trocar senha, criar login, excluir", descricao: "Como resolver sozinha quem esqueceu a senha, quem não tem e-mail de verdade e quem precisa ser removido — e o que acontece com o acesso dela.", url: "docs/manuais/cadastros.html#acessos" },
  { categoria: "cadastros", tipo: "passo", titulo: "Importar turmas por PDF", descricao: "Enviar a lista de turmas, conferir a prévia, escolher o professor de cada linha e evitar turmas duplicadas.", url: "docs/manuais/cadastros.html#importar-turmas" },
  { categoria: "cadastros", tipo: "passo", titulo: "Senhas e login: reenviar acesso de aluno e responsável", descricao: "Quem esqueceu a senha: localizar pelo e-mail ou telefone, ver a senha guardada, enviar por WhatsApp, e-mail ou copiar, e criar logins que faltam.", url: "docs/manuais/senhas-e-login.html" },
  { categoria: "cadastros", tipo: "passo", titulo: "Padronizar e recriar logins em lote", descricao: "Gerar login de todos que não têm, recriar quem está com senha não registrada e padronizar logins fora do padrão.", url: "docs/manuais/senhas-e-login.html#lote" },
  { professor: true, categoria: "cadastros", tipo: "passo", titulo: "Minha ficha e ficha do professor", descricao: "O que preencher (contato de emergência, alergias, tipo sanguíneo…), quem enxerga e como a secretaria abre a ficha de um professor.", url: "docs/manuais/ficha.html" },

  // ---- Turmas, alunos e calendário
  { categoria: "rotina", tipo: "passo", titulo: "Criar e ajustar turmas", descricao: "Nome, horário, sala e disciplina; colocar e tirar alunos de uma turma; quando excluir.", url: "docs/manuais/rotina.html#turmas" },
  { categoria: "rotina", tipo: "passo", titulo: "Cursos e modalidades da unidade", descricao: "Criar, renomear, desativar e excluir cursos e combos (modalidades); por que o nome do curso em uso não muda.", url: "docs/manuais/cursos-e-turmas.html#cursos" },
  { categoria: "rotina", tipo: "passo", titulo: "Salas e dados das turmas", descricao: "Cadastrar salas, editar nome, curso e sala de cada turma e entender o aviso de conflito de sala.", url: "docs/manuais/cursos-e-turmas.html#salas" },
  { categoria: "rotina", tipo: "visual", titulo: "Ficha do aluno por dentro", descricao: "Dados, turma, contato, aniversário, situação do contrato e financeiro — o que dá para editar em cada campo.", url: "docs/manuais/rotina.html#ficha-aluno" },
  { categoria: "rotina", tipo: "passo", titulo: "Publicar solicitações para as famílias", descricao: "Avisos gerais (assinar contrato, preencher a ficha, entregar documentos): modelos prontos, botão que leva à aba certa, corrigir, desativar e o que a família vê.", url: "docs/manuais/solicitacoes.html" },
  { categoria: "rotina", tipo: "passo", titulo: "Lançar itens no calendário da unidade", descricao: "Dia sem aula, prova, atividade e aviso; escolher quem recebe (alunos, responsáveis, professores) e por curso.", url: "docs/manuais/rotina.html#calendario-unidade" },
  { categoria: "rotina", tipo: "visual", titulo: "Como o calendário aparece para a família", descricao: "Cores de presença, faltas justificadas, ícone de observação do professor e os avisos da escola vistos pelo responsável.", url: "docs/manuais/rotina.html#calendario-familia" },

  // ---- Horários e agenda
  { professor: true, categoria: "horarios", tipo: "passo", titulo: "Aba Horários: agenda do dia, da semana e do mês", descricao: "Navegar pela agenda, filtrar por turma ou professor, abrir a ficha da aula e ir direto para a chamada.", url: "docs/manuais/horarios.html" },
  { professor: true, categoria: "horarios", tipo: "passo", titulo: "Remarcar ou cancelar uma aula", descricao: "Só aquele dia, cancelamento ou mudança do horário fixo; aviso de conflito e como voltar ao horário normal.", url: "docs/manuais/horarios.html#alterar" },
  { professor: true, categoria: "horarios", tipo: "passo", titulo: "Lembretes e avisos para a turma", descricao: "Enviar recado que aparece no calendário dos alunos e responsáveis da turma.", url: "docs/manuais/horarios.html#lembrete" },
  { professor: true, categoria: "horarios", tipo: "passo", titulo: "Criar turma com dias e horários", descricao: "Nome, professor, disciplina, sala, encontros da semana e alunos; como resolver \"Turmas sem horário definido\".", url: "docs/manuais/horarios.html#turma" },
  { professor: true, categoria: "horarios", tipo: "passo", titulo: "Anotações pessoais", descricao: "Anotações que só você vê, soltas ou ligadas a uma turma.", url: "docs/manuais/horarios.html#anotacoes" },
  { categoria: "horarios", tipo: "visual", titulo: "Relatório do dia: quem fez a chamada hoje", descricao: "Aulas previstas, chamadas feitas e pendentes, quem faltou e o que fazer com chamada atrasada (inclusive o prazo de 30 dias do professor e as pendências contadas desde 19/10).", url: "docs/manuais/relatorio-do-dia.html" },
  { professor: true, categoria: "horarios", tipo: "referencia", titulo: "Normas da chamada: prazo de 30 dias e pendências desde 19/10", descricao: "Até 30 dias o professor registra e edita sozinho; com 31 dias ou mais, Solicitar ajuste para a secretaria. Cores de Relatórios e pendências desde 19/10, início do uso do app.", url: "docs/manuais/chamada-prazos-e-transferencia.html#prazo" },
  { categoria: "horarios", tipo: "passo", titulo: "Transferir turma (e chamadas) para outro professor", descricao: "Trocar o professor de uma turma ou de todas as turmas de alguém: data em que o novo assume, levar só as chamadas a partir dela ou todo o histórico, e o que fazer antes de excluir um professor.", url: "docs/manuais/chamada-prazos-e-transferencia.html#transferencia" },
  { categoria: "horarios", tipo: "referencia", titulo: "Como avisar as famílias: qual ferramenta usar", descricao: "Horários, Calendário da unidade ou Comunicados: quando usar cada um e quem recebe.", url: "docs/manuais/avisar-familias.html" },

  // ---- Financeiro
  { categoria: "financeiro", tipo: "passo", titulo: "Lançar mensalidades", descricao: "Competência, valor e vencimento — pela aba Financeiro ou direto na ficha do aluno.", url: "docs/manuais/financeiro.html#lancar" },
  { categoria: "financeiro", tipo: "passo", titulo: "Anexar Pix copia e cola, código de barras e boleto", descricao: "O que dá para anexar em cada cobrança, limite de tamanho do PDF e como o responsável vê isso.", url: "docs/manuais/financeiro.html#anexos" },
  { categoria: "financeiro", tipo: "visual", titulo: "Boletos e cobranças: visão geral", descricao: "Onde fica a aba Financeiro, como a secretaria só lança e o que a família vê, mês a mês, com vencimento e forma de pagamento.", url: "docs/manuais/financeiro-boletos.html" },
  { categoria: "financeiro", tipo: "automatico", titulo: "Leitura automática do PDF do boleto", descricao: "Ao anexar o PDF, o app preenche código de barras, Pix, valor e vencimento sozinho. O que ele lê e quando precisa digitar à mão.", url: "docs/manuais/financeiro-boletos.html#leitura" },
  { categoria: "financeiro", tipo: "automatico", titulo: "Cobrança nova no dia 01 e aviso na tela", descricao: "A família vê a cobrança a partir do dia 01 do mês de referência e recebe um aviso ao entrar no app. Sem mensagem da secretaria.", url: "docs/manuais/financeiro-boletos.html#dia-01" },
  { categoria: "financeiro", tipo: "automatico", titulo: "Vencimentos no calendário do responsável", descricao: "O dia de vencimento de cada boleto aparece marcado com \"$\" no calendário, com valor e forma de pagamento.", url: "docs/manuais/financeiro-boletos.html#calendario" },
  
  // ---- Contratos
  { categoria: "contratos", tipo: "passo", titulo: "Gerar um contrato pronto para assinar", descricao: "Escolher o CNPJ (que define unidade, endereço e sócia), preencher aluno, curso, horário e valores, e imprimir ou salvar em PDF.", url: "docs/manuais/contratos.html#gerar" },
  { categoria: "contratos", tipo: "passo", titulo: "Importar contratos em lote", descricao: "Enviar vários contratos de uma vez, conferir o que foi lido e corrigir o que veio errado antes de confirmar.", url: "docs/manuais/contratos.html#importar" },
  { categoria: "contratos", tipo: "passo", titulo: "Acompanhar assinaturas pendentes", descricao: "Mandar o PDF pelo WhatsApp, marcar como assinado quando voltar e o que fazer se a página for recarregada.", url: "docs/manuais/contratos.html#assinaturas" },

  // ---- Acompanhamento pedagógico
  { categoria: "pedagogico", tipo: "visual", titulo: "Estatísticas e alunos com faltas", descricao: "Leitura do painel dos últimos 30 dias e da lista de acompanhamento recomendado.", url: "docs/manuais/pedagogico.html#estatisticas" },
  { professor: true, categoria: "pedagogico", tipo: "passo", titulo: "Boletim de Inglês (Report Card)", descricao: "Quem preenche, os seis critérios, as notas do semestre, o feedback e o que o aluno e o responsável enxergam.", url: "docs/manuais/pedagogico.html#boletim" },
  { categoria: "pedagogico", tipo: "passo", titulo: "Avaliação institucional", descricao: "Abrir e bloquear respostas, criar perguntas próprias e ler o resultado consolidado sem identificar quem respondeu.", url: "docs/manuais/pedagogico.html#avaliacao" },
  { professor: true, categoria: "pedagogico", tipo: "passo", titulo: "Certificados", descricao: "Anexar o link do certificado (Drive) ao fim do módulo, por que a Recreação não entra e como a família pede o dela.", url: "docs/manuais/pedagogico.html#certificados" },
  { categoria: "pedagogico", tipo: "passo", titulo: "Aniversários e mensagem no WhatsApp", descricao: "Como a mensagem já vem pronta e para quem ela vai: o aluno, se tiver WhatsApp, ou o responsável.", url: "docs/manuais/pedagogico.html#aniversarios" },
  { professor: true, categoria: "pedagogico", tipo: "visual", titulo: "Do professor ao boletim: notas e atividades", descricao: "Como o professor lança atividades e notas nas duas etapas e como o boletim do aluno é montado a partir delas.", url: "docs/manuais/pedagogico.html#notas" },
  { professor: true, categoria: "pedagogico", tipo: "passo", titulo: "Conteúdos do semestre", descricao: "Cadastrar, corrigir e excluir os conteúdos de cada disciplina; é essa lista que aparece na hora da chamada. A secretaria cuida da lista de qualquer professor.", url: "docs/manuais/conteudos.html#semestre" },
  { professor: true, categoria: "pedagogico", tipo: "visual", titulo: "Conteúdos por turma: o que já foi dado", descricao: "Relatório aula a aula de cada turma, aulas sem conteúdo informado e, para a secretaria, como corrigir uma aula que já passou.", url: "docs/manuais/conteudos.html#por-turma" },

  // ---- Guias por perfil
  { professor: true, categoria: "perfis", tipo: "visual", titulo: "Guia do professor: chamada, conteúdos e notas", descricao: "Aulas de hoje, prazo de 30 dias da chamada, turma transferida, Conteúdos do semestre e Notas e atividades — e como isso vira o boletim.", url: "docs/manuais/guia-professor.html" },
  { categoria: "perfis", tipo: "visual", titulo: "Guia do aluno e do responsável", descricao: "Calendário, boletim, presença, certificados, financeiro e comunicados, como a família vê.", url: "docs/manuais/guia-familia.html" },

  // ---- Funções automáticas
  { categoria: "automatico", tipo: "automatico", titulo: "IDALUNO sequencial", descricao: "Cada novo aluno recebe o próximo número (0001, 0002…) sozinho, para todas as unidades — e o botão Gerar IDALUNO numera os alunos antigos.", url: "docs/manuais/automatico.html#idaluno" },
  { professor: true, categoria: "automatico", tipo: "automatico", titulo: "Fotos padrão por perfil", descricao: "Menino/menina, professor/professora e a foto da secretaria de cada unidade; quando aparecem as iniciais no lugar.", url: "docs/manuais/automatico.html#fotos" },
  { categoria: "automatico", tipo: "automatico", titulo: "Situação financeira calculada", descricao: "Em dia, atrasada há X dias e próxima cobrança são calculadas sozinhas a partir das mensalidades lançadas — nunca digitadas.", url: "docs/manuais/automatico.html#situacao-financeira" },
  { professor: true, categoria: "automatico", tipo: "automatico", titulo: "Cores e alertas da presença", descricao: "Verde, amarelo e vermelho no calendário, a regra do \"pior status do dia\" e o alerta de observação do professor.", url: "docs/manuais/automatico.html#cores" },
  { professor: true, categoria: "automatico", tipo: "automatico", titulo: "Boletim montado sozinho", descricao: "As notas do aluno vêm das atividades lançadas pelo professor; ninguém precisa digitar de novo.", url: "docs/manuais/automatico.html#boletim-auto" },
  { categoria: "automatico", tipo: "automatico", titulo: "Senha nova encerra sessões antigas", descricao: "Ao trocar a senha de alguém, quem estava logado com a antiga é desconectado em até 1 hora.", url: "docs/manuais/automatico.html#senha-sessoes" },
  { categoria: "automatico", tipo: "automatico", titulo: "Nome e disciplinas sempre iguais", descricao: "Ao editar um professor, o app atualiza o cadastro, a lista da Gestão e o vínculo com cada unidade de uma vez.", url: "docs/manuais/automatico.html#nome-disciplinas" },
  { professor: true, categoria: "automatico", tipo: "automatico", titulo: "Saudação e status do dia", descricao: "Bom dia/tarde/noite e o selo \"Em andamento\" (aluno), \"Presente agora\" (família) ou \"Agenda do dia\", conforme o horário do relógio.", url: "docs/manuais/automatico.html#saudacao" },

  // ---- Quando algo dá errado
  { categoria: "ajuda", tipo: "referencia", titulo: "A pessoa não consegue entrar", descricao: "Checklist: tem login? o e-mail está certo? a senha foi trocada? o cadastro foi excluído? Quando criar um novo acesso.", url: "docs/manuais/ajuda.html#entrar" },
  { professor: true, categoria: "ajuda", tipo: "referencia", titulo: "\"Não foi possível salvar\" (permission-denied)", descricao: "O que essa mensagem significa, o que conferir (unidade, tipo de acesso) e quando acionar o suporte.", url: "docs/manuais/ajuda.html#permissao" },
  { categoria: "ajuda", tipo: "referencia", titulo: "Códigos de erro entre parênteses (unavailable, unauthenticated…)", descricao: "O que cada código das mensagens de erro significa — permission-denied, sem conexão, sessão expirada, não encontrado — e o que fazer em cada caso.", url: "docs/manuais/ajuda.html#codigos" },
  { categoria: "ajuda", tipo: "referencia", titulo: "O PDF não foi lido", descricao: "Por que PDFs escaneados (imagem) não funcionam, como exportar de novo com texto selecionável e como preencher à mão.", url: "docs/manuais/ajuda.html#pdf" },
  { categoria: "ajuda", tipo: "referencia", titulo: "A foto não aparece", descricao: "Sexo não informado no cadastro, arquivo de imagem faltando ou com nome diferente, e como corrigir.", url: "docs/manuais/ajuda.html#foto" },
  { professor: true, categoria: "ajuda", tipo: "referencia", titulo: "Como falar com o suporte", descricao: "Quando chamar, o que enviar junto (print, nome da pessoa, o que estava fazendo) e os canais de contato.", url: "docs/manuais/ajuda.html#suporte" },
];

/* Cursos oferecidos por unidade. Usado no cadastro de aluno (escolhe o
   curso em que ele entra) e no cadastro de professor (restringe a
   disciplina às opções que a unidade realmente oferece). Se a escola não
   bater com nenhum nome abaixo, cai no catálogo completo por segurança. */
const CURSOS_POR_ESCOLA = {
  salto: ["Inglês", "Recreação", "Robótica", "Informática"],
  prata: ["Inglês", "Informática"],
};
const TODOS_OS_CURSOS = ["Inglês", "Recreação", "Robótica", "Informática"];

/* Modalidades = combos de cursos vendidos juntos. Aparecem nas listas ao
   lado dos cursos avulsos (contrato, cadastro de aluno, disciplinas do
   professor, criação/importação de turmas). O nome é os cursos unidos por
   " + " — é assim que o sistema sabe quais cursos compõem a modalidade. */
const SEPARADOR_MODALIDADE = " + ";
const MODALIDADES_POR_ESCOLA = {
  salto: ["Inglês + Recreação + Robótica", "Inglês + Informática"],
  prata: ["Inglês + Informática"],
};

/* "Inglês + Informática" -> ["Inglês", "Informática"]; curso avulso volta
   como lista de um item só. */
function cursosDaModalidade(nome){
  return String(nome || "").split("+").map(x => x.trim()).filter(Boolean);
}

/* Cursos avulsos + modalidades da unidade (nessa ordem). */
function cursosEModalidadesDaEscola(nomeEscola){
  const nome = (nomeEscola || "").toLowerCase();
  const doCatalogo = modalidadesAtivasDoCatalogo(catalogoDaEscolaPeloNome(nomeEscola));
  const combos = doCatalogo
    || (nome.includes("prata") ? MODALIDADES_POR_ESCOLA.prata
    : nome.includes("salto") ? MODALIDADES_POR_ESCOLA.salto
    : [...new Set([...MODALIDADES_POR_ESCOLA.salto, ...MODALIDADES_POR_ESCOLA.prata])]);
  return [...cursosDaEscola(nomeEscola), ...combos];
}

/* Catálogo personalizado da unidade (aba "Cursos e turmas"), achado pelo
   nome porque essas funções recebem o nome da escola. null = usa o padrão
   acima. */
function catalogoDaEscolaPeloNome(nomeEscola){
  if(!nomeEscola) return null;
  const escola = Object.values(state.data?.escolas || {}).find(e => e && e.nome === nomeEscola);
  return escola?.catalogo || null;
}

/* Lista padrão (a do código) de cursos e modalidades de uma unidade —
   é o ponto de partida da aba "Cursos e turmas". */
function padraoDoCatalogo(nomeEscola){
  const nome = (nomeEscola || "").toLowerCase();
  const chave = nome.includes("prata") ? "prata" : nome.includes("salto") ? "salto" : null;
  return {
    cursos: chave ? [...CURSOS_POR_ESCOLA[chave]] : [...TODOS_OS_CURSOS],
    modalidades: chave
      ? [...MODALIDADES_POR_ESCOLA[chave]]
      : [...new Set([...MODALIDADES_POR_ESCOLA.salto, ...MODALIDADES_POR_ESCOLA.prata])],
  };
}

/* Versão de cursosDasEscolas (professor em mais de uma unidade) que inclui as modalidades. */
function cursosEModalidadesDasEscolas(escolaIds){
  if(!Array.isArray(escolaIds) || escolaIds.length === 0) return [...TODOS_OS_CURSOS, ...new Set([...MODALIDADES_POR_ESCOLA.salto, ...MODALIDADES_POR_ESCOLA.prata])];
  const combinados = new Set();
  escolaIds.forEach(id => {
    cursosEModalidadesDaEscola(state.data.escolas?.[id]?.nome || "").forEach(x => combinados.add(x));
  });
  return Array.from(combinados);
}

/* Uma disciplina/turma bate com uma lista de cursos se ela mesma, ou
   qualquer curso que a compõe (no caso de modalidade), está na lista. */
function disciplinaCasaComCursos(disciplina, cursos){
  return cursosDaModalidade(disciplina).some(d => cursos.includes(d)) || cursos.includes(disciplina);
}

/* Ordem da semana, usada pra manter os dias escolhidos no contrato
   sempre na sequência certa ("terça-feira e quinta-feira"). */
const DIAS_SEMANA_ORDEM = ["segunda-feira","terça-feira","quarta-feira","quinta-feira","sexta-feira","sábado"];

/* Nomes dos meses usados na aba "Aniversários". */
const MESES_CURTOS = ["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"];
const MESES_LONGOS = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];

function cursosDaEscola(nomeEscola){
  const doCatalogo = cursosAtivosDoCatalogo(catalogoDaEscolaPeloNome(nomeEscola));
  if(doCatalogo) return doCatalogo;
  const nome = (nomeEscola || "").toLowerCase();
  if(nome.includes("prata")) return CURSOS_POR_ESCOLA.prata;
  if(nome.includes("salto")) return CURSOS_POR_ESCOLA.salto;
  return TODOS_OS_CURSOS;
}

/* Une os cursos oferecidos por um conjunto de escolas — usado no cadastro
   de professor quando ele dá aula em mais de uma unidade, pra mostrar só
   as disciplinas que fazem sentido pra pelo menos uma delas. */
function cursosDasEscolas(escolaIds){
  if(!Array.isArray(escolaIds) || escolaIds.length === 0) return TODOS_OS_CURSOS;
  const combinados = new Set();
  escolaIds.forEach(id => {
    const nome = state.data.escolas?.[id]?.nome || "";
    cursosDaEscola(nome).forEach(c => combinados.add(c));
  });
  return combinados.size ? Array.from(combinados) : TODOS_OS_CURSOS;
}

/* ---------------- Importação de turmas por texto colado (PDF) ----------------
   A secretaria recebe listas de turmas em PDF (uma por unidade), sempre no
   formato "TURMA  DIA  HORÁRIO  PROFESSOR(A)" — uma turma por linha. Pedir
   pra colar o texto (em vez de tentar ler o PDF binário no navegador) é bem
   mais confiável: o texto copiado do PDF já vem limpo, sem precisar de
   nenhuma biblioteca de leitura de PDF nem lidar com a posição de cada
   palavra na página. */
const DIA_SEMANA_REGEX_FONTE = "segunda-feira|segunda|ter[çc]a-feira|ter[çc]a|quarta-feira|quarta|quinta-feira|quinta|sexta-feira|sexta|s[áa]bado|domingo";
const DIA_SEMANA_REGEX = new RegExp(`(?:${DIA_SEMANA_REGEX_FONTE})(?:\\s*(?:,|e)\\s*(?:${DIA_SEMANA_REGEX_FONTE}))*`, "i");
const HORARIO_REGEX = /(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/;

/* Parentesco do responsável com o aluno — aparece na lista da Gestão e na
   ficha do aluno. Guardado em responsaveis/{id}.parentesco. */
const PARENTESCOS = [
  { key: "pai", label: "Pai" },
  { key: "mae", label: "Mãe" },
  { key: "responsavel_legal", label: "Responsável legal" },
];
function parentescoLabel(chave){
  const p = PARENTESCOS.find(x => x.key === chave);
  return p ? p.label : "";
}
function parentescoSelectHtml(id, valor){
  return `<select id="${id}" class="teacher-text-input">
    <option value="" ${!valor ? "selected" : ""}>Parentesco (opcional)</option>
    ${PARENTESCOS.map(p => `<option value="${p.key}" ${valor === p.key ? "selected" : ""}>${p.label}</option>`).join("")}
  </select>`;
}

function normalizarNome(s){
  return (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

// Aponta o PDF.js (carregado via <script> no index.html) pro worker certo,
// da mesma versão. Sem isso, ele tenta rodar sem worker e falha lento.
if(typeof window !== "undefined" && window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions){
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
}

/* Lê um arquivo PDF (a lista de turmas) direto no navegador e devolve o
   texto reconstruído linha por linha, pronto pra passar pra
   interpretarTextoTurmas() — igual ficaria se a pessoa tivesse copiado e
   colado o texto à mão. Cada item de texto do PDF vem com a posição (x,y)
   na página; agrupamos os que têm o mesmo "y" (mesma altura) numa linha e
   ordenamos por "x" (esquerda pra direita) pra reconstruir a ordem das
   colunas da tabela. Só funciona com PDF de texto de verdade — um PDF
   escaneado (foto/imagem da tabela) não tem essa camada de texto. */
async function extrairTextoDoPdf(file){
  if(!window.pdfjsLib) throw new Error("pdfjs-nao-carregado");
  const buffer = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;
  const linhas = [];
  for(let p = 1; p <= pdf.numPages; p++){
    const page = await pdf.getPage(p);
    // "disableCombineTextItems" faz o pdf.js devolver um item por posição
    // de verdade, sem juntar pedaços sozinho — é o que deixa o cálculo do
    // vão abaixo (item por item) confiável.
    const content = await page.getTextContent({ disableCombineTextItems: true });
    const grupos = [];
    content.items.forEach(item => {
      if(!item.str || !item.str.trim()) return;
      const y = Math.round(item.transform[5]);
      let grupo = grupos.find(g => Math.abs(g.y - y) <= 3);
      if(!grupo){ grupo = { y, itens: [] }; grupos.push(grupo); }
      grupo.itens.push({ x: item.transform[4], largura: item.width || 0, texto: item.str });
    });
    grupos.sort((a, b) => b.y - a.y); // maior y = mais acima na página → lê de cima pra baixo
    grupos.forEach(g => {
      // Só entra espaço entre dois pedaços quando existe um vão de verdade
      // entre eles. Sem isso, uma palavra acentuada que o PDF divide em
      // vários itens colados (ex.: "PRESTA" + "ÇÃ" + "O", sem nenhuma
      // distância entre um e outro) ganhava espaço no meio ("PRESTA ÇÃ O")
      // e quebrava qualquer busca de texto por essa palavra depois.
      const itens = g.itens.sort((a, b) => a.x - b.x);
      let linha = "";
      let fimAnterior = null;
      itens.forEach(it => {
        if(fimAnterior !== null && (it.x - fimAnterior) > 1) linha += " ";
        linha += it.texto;
        fimAnterior = it.x + it.largura;
      });
      linha = linha.replace(/\s+/g, " ").trim();
      if(linha) linhas.push(linha);
    });
  }
  return linhas.join("\n");
}


/* ------------------------------------------------------------------
   OCR para PDFs escaneados (contratos).
   Um PDF escaneado é só uma foto de cada página: o pdf.js não acha texto
   nenhum nele. Aqui desenhamos cada página num <canvas> e passamos pelo
   Tesseract.js (OCR em português), tudo no navegador. O worker é criado
   uma vez e reaproveitado entre as páginas/arquivos; os dados do idioma
   (~2 MB) baixam na primeira vez e ficam em cache.
   ------------------------------------------------------------------ */
let _ocrWorkers = [];
/* Quantos workers de OCR rodam juntos: 2 em aparelhos com 4+ núcleos (a
   maioria dos computadores e celulares atuais), 1 nos mais fracos pra não
   estourar a memória. Cada worker lê uma página enquanto o outro lê outra. */
function quantidadeWorkersOcr(){
  const nucleos = Number(navigator.hardwareConcurrency) || 2;
  return nucleos >= 4 ? 2 : 1;
}
async function obterOcrWorkers(){
  if(!window.Tesseract) throw new Error("tesseract-nao-carregado");
  if(!_ocrWorkers.length){
    const n = quantidadeWorkersOcr();
    _ocrWorkers = await Promise.all(Array.from({ length: n }, async () => {
      const w = await window.Tesseract.createWorker("por");
      // modo 6 = "bloco único de texto": foi o que melhor leu o modelo de contrato
      await w.setParameters({ tessedit_pageseg_mode: "6" });
      return w;
    }));
  }
  return _ocrWorkers;
}
async function encerrarOcrWorker(){
  const lista = _ocrWorkers;
  _ocrWorkers = [];
  for(const w of lista){ try { await w.terminate(); } catch(e){} }
}

/* Deixa a página em tons de cinza e estica o contraste: escaneados claros,
   apagados ou cinzentos (papel amarelado, impressora fraca) passam a ter
   fundo branco e letra escura, o que o OCR lê bem melhor. Em página que já
   está nítida quase não muda nada. */
function melhorarContrasteParaOcr(canvas){
  const ctx = canvas.getContext("2d");
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const n = d.length / 4;
  const cinza = new Uint8Array(n);
  const hist = new Uint32Array(256);
  for(let i = 0, j = 0; j < n; i += 4, j++){
    const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0;
    cinza[j] = g; hist[g]++;
  }
  // ignora 1% dos pixels mais escuros e 1% dos mais claros (poeira, bordas)
  const corte = n * 0.01;
  let acc = 0, lo = 0, hi = 255;
  for(let v = 0; v < 256; v++){ acc += hist[v]; if(acc >= corte){ lo = v; break; } }
  acc = 0;
  for(let v = 255; v >= 0; v--){ acc += hist[v]; if(acc >= corte){ hi = v; break; } }
  const faixa = hi - lo;
  if(faixa < 40){ return; } // página quase uniforme: não mexe
  const fator = 255 / faixa;
  for(let i = 0, j = 0; j < n; i += 4, j++){
    let v = (cinza[j] - lo) * fator;
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
}

/* Lê um PDF escaneado página por página. `aoProgresso(paginaAtual, total)`
   é opcional, só pra mostrar "página 3 de 6" na tela. */
async function extrairTextoDoPdfComOcr(file, aoProgresso){
  if(!window.pdfjsLib) throw new Error("pdfjs-nao-carregado");
  const workers = await obterOcrWorkers();
  const buffer = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;
  const total = pdf.numPages;
  const paginas = new Array(total).fill("");
  const livres = workers.slice();
  const emAndamento = new Set();
  let concluidas = 0;
  if(aoProgresso) aoProgresso(1, total);
  for(let p = 1; p <= total; p++){
    // espera algum worker ficar livre antes de desenhar a próxima página
    while(livres.length === 0) await Promise.race(emAndamento);
    const page = await pdf.getPage(p);
    // escala 2.5 ≈ 180 dpi numa folha A4: nítido o bastante pro OCR sem pesar
    const viewport = page.getViewport({ scale: 2.5 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    try { melhorarContrasteParaOcr(canvas); } catch(e){ /* sem o ajuste, lê assim mesmo */ }
    const worker = livres.pop();
    const tarefa = worker.recognize(canvas)
      .then(({ data }) => { paginas[p - 1] = data.text || ""; })
      .finally(() => {
        canvas.width = canvas.height = 0; // libera memória
        livres.push(worker);
        emAndamento.delete(tarefa);
        concluidas++;
        if(aoProgresso) aoProgresso(Math.min(concluidas + 1, total), total);
      });
    emAndamento.add(tarefa);
  }
  await Promise.all(emAndamento);
  return paginas.join("\n");
}

/* Tenta o texto "de verdade" do PDF primeiro (rápido e exato); se vier
   quase vazio — PDF escaneado — cai pro OCR. Devolve também se usou OCR,
   pra tela avisar a secretaria pra conferir os dados com mais atenção. */
async function extrairTextoContrato(file, aoProgresso){
  let texto = "";
  try { texto = await extrairTextoDoPdf(file); } catch(err){
    if(err?.message === "pdfjs-nao-carregado") throw err;
  }
  if(texto.replace(/\s+/g, "").length >= 300) return { texto, ocr: false };
  const ocrTexto = await extrairTextoDoPdfComOcr(file, aoProgresso);
  return { texto: ocrTexto, ocr: true };
}

/* Tenta casar o nome de professor(a) que veio no PDF (geralmente só o
   primeiro nome, ex.: "Márcia") com alguém já cadastrado na unidade. Não é
   uma correspondência perfeita — por isso o preview sempre deixa a
   secretaria trocar manualmente antes de confirmar. */
function casarProfessorPorNome(nomePdf, professores){
  const alvo = normalizarNome(nomePdf);
  if(!alvo) return null;
  let match = professores.find(p => normalizarNome(p.nome) === alvo);
  if(match) return match;
  match = professores.find(p => {
    const pn = normalizarNome(p.nome);
    return pn.includes(alvo) || alvo.includes(pn);
  });
  if(match) return match;
  const alvoPalavras = alvo.split(/\s+/).filter(Boolean);
  match = professores.find(p => normalizarNome(p.nome).split(/\s+/).some(w => alvoPalavras.includes(w)));
  return match || null;
}

function adivinharDisciplina(turmaRaw, cursosDisponiveis){
  const alvo = normalizarNome(turmaRaw);
  if(alvo.includes("recrea") && cursosDisponiveis.includes("Recreação")) return "Recreação";
  if(alvo.includes("robotica") && cursosDisponiveis.includes("Robótica")) return "Robótica";
  if(alvo.includes("informatica") && cursosDisponiveis.includes("Informática")) return "Informática";
  return cursosDisponiveis.includes("Inglês") ? "Inglês" : (cursosDisponiveis[0] || "Inglês");
}

/* A Recreação é só um turno de brincadeiras, sem módulo nem avaliação —
   por isso não entra na aba "Certificados" (nem do lado de quem anexa,
   nem do lado do aluno/responsável). Recebe a disciplina da turma quando
   tem (mais confiável) ou o nome da turma como alternativa, e usa a mesma
   heurística de texto de adivinharDisciplina. */
function ehTurmaDeRecreacao(textoOuTurma){
  const texto = normalizarNome(textoOuTurma || "");
  // Modalidade (ex.: "Inglês + Recreação + Robótica") não é Recreação pura:
  // o aluno tem login, certificados e ficha como os demais cursos.
  if(texto.includes("+")) return false;
  return texto.includes("recrea");
}

/* Recebe o texto colado (várias linhas) e devolve uma lista de linhas
   interpretadas, já tentando casar professor e disciplina — pronta pra
   virar a tabela de prévia. Linhas que não têm um horário reconhecível
   (ex.: o cabeçalho "TURMA DIA HORÁRIO PROFESSOR(A)") são ignoradas. */
function interpretarTextoTurmas(texto, escolaNome, professores){
  const cursosDisponiveis = cursosDaEscola(escolaNome);
  const linhas = (texto || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const resultado = [];
  linhas.forEach(linha => {
    const horarioMatch = linha.match(HORARIO_REGEX);
    if(!horarioMatch) return; // provavelmente o cabeçalho, ou linha vazia/quebrada
    const diaMatch = linha.slice(0, horarioMatch.index).match(DIA_SEMANA_REGEX);
    if(!diaMatch) return; // linha fora do formato esperado

    const turmaRaw = linha.slice(0, diaMatch.index).trim().replace(/[-–—]+$/, "").trim();
    const diaRaw = diaMatch[0].trim();
    const horarioRaw = `${horarioMatch[1]} - ${horarioMatch[2]}`;
    const professorRaw = linha.slice(horarioMatch.index + horarioMatch[0].length).trim();
    if(!turmaRaw || !professorRaw) return;

    const professorEncontrado = casarProfessorPorNome(professorRaw, professores);
    resultado.push({
      turmaRaw, diaRaw, horarioRaw, professorRaw,
      professorId: professorEncontrado ? professorEncontrado.id : "",
      disciplina: adivinharDisciplina(turmaRaw, cursosDisponiveis),
      selecionada: true,
    });
  });
  return resultado;
}

/* Roda interpretarTextoTurmas() em cima do texto (colado ou extraído do
   PDF) e atualiza o estado do modal de importação com o resultado —
   chamada tanto pelo botão "Analisar" quanto, automaticamente, depois de
   ler um PDF enviado direto. */
function analisarTextoImportado(texto){
  state.importTurmasTexto = texto;
  state.importTurmasResultado = null;
  const escola = state.data.escolas?.[state.escolaSelecionadaId];
  const professores = state.gestaoProfessores || [];
  const linhas = interpretarTextoTurmas(texto, escola?.nome || "", professores);
  if(linhas.length === 0){
    state.importTurmasErro = "Não encontrei nenhuma linha no formato esperado (turma, dia, horário e professor) dentro desse PDF. Verifique se o arquivo tem o formato certo, ou crie as turmas manualmente pelo botão \"Criar turma\".";
    state.importTurmasPreview = null;
  } else {
    state.importTurmasErro = "";
    state.importTurmasPreview = linhas;
  }
  render();
}

/* Grava as linhas marcadas como turmas de verdade (coleção "turmas"),
   pulando qualquer linha sem professor escolhido e qualquer turma que já
   exista na unidade com o mesmo nome + horário (evita duplicar se a
   secretaria importar a mesma lista duas vezes). */
async function importarTurmasEmLote(linhas, escolaId, escolaNome, professores){
  const existentesSnap = await getDocs(query(collection(db, "turmas"), where("escolaId", "==", escolaId)));
  const chavesExistentes = new Set(existentesSnap.docs.map(d => {
    const dados = d.data();
    return `${normalizarNome(dados.nome)}|${normalizarNome(dados.horario)}`;
  }));

  let criadas = 0, puladasSemProfessor = 0, puladasDuplicadas = 0;
  for(const linha of linhas){
    if(!linha.selecionada) continue;
    if(!linha.professorId){ puladasSemProfessor++; continue; }
    const horario = `${linha.diaRaw}, ${linha.horarioRaw}`;
    const chave = `${normalizarNome(linha.turmaRaw)}|${normalizarNome(horario)}`;
    if(chavesExistentes.has(chave)){ puladasDuplicadas++; continue; }

    const professor = professores.find(p => p.id === linha.professorId);
    await setDoc(doc(collection(db, "turmas")), {
      nome: linha.turmaRaw,
      horario,
      sala: "",
      escola: escolaNome,
      escolaId,
      disciplina: linha.disciplina,
      professorId: linha.professorId,
      alunos: [],
    });
    chavesExistentes.add(chave);
    criadas++;
  }
  return { criadas, puladasSemProfessor, puladasDuplicadas, total: linhas.filter(l => l.selecionada).length };
}


function markSvg(size){
  return `<svg width="${size}" height="${size}" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="markGrad" x1="0" y1="0" x2="100" y2="100">
      <stop offset="0" stop-color="#E9CE8C"/><stop offset="1" stop-color="#9C7A2E"/>
    </linearGradient></defs>
    <circle cx="63" cy="22" r="11" fill="url(#markGrad)"/>
    <path d="M20 24 C40 30 52 46 55 66 C58 46 40 28 20 24 Z" fill="url(#markGrad)" opacity="0.9"/>
    <path d="M80 34 C68 46 60 58 55 78 C68 66 82 54 80 34 Z" fill="url(#markGrad)" opacity="0.9"/>
    <path d="M50 40 C56 54 56 66 50 86 C44 66 44 54 50 40 Z" fill="url(#markGrad)"/>
  </svg>`;
}

function escapeHtml(value){
  return String(value || "").replace(/[&<>"]/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" })[char]);
}

/* ================================================================== */
/* App state                                                            */
/* ================================================================== */
const state = {
  screen: "login",        // login | carregando | escola-picker | aluno | familia | instituicao | professor
  authUser: null,
  perfil: null,            // documento de usuarios/{uid}
  loginCarregando: false,
  loginErro: "",
  loginAviso: "",

  // dados carregados do Firestore para a sessão atual
  data: {
    aluno: null,               // { id, nome, turma, foto, notas, presenca, financeiro, comunicados }
    familiaAlunos: [],         // mesma forma acima, um por filho
    professorNome: "",
    professorDisciplinas: [],  // pode dar mais de uma disciplina
    professorTurmas: [],       // [{ id, nome, horario, sala, escola, disciplina, alunos:[nomes] }]
    escolas: {},                // { [escolaId]: { nome, uf, data, turmas, faltantes, alunos } }
  },

  alunoTab: "calendario",
  familiaTab: "calendario",
  cal: calNovoEstado(),          // calendário (aluno / responsável / professor) — ver seção "Calendário"
  boletim: { cache: {} },        // notas do aluno/responsável — { cache: { [alunoId]: { registros, carregando, erro, carregadoEm } } }
  aval: avalNovoEstado(),        // aba Avaliações (boletim de Inglês + avaliação institucional) — ver avaliacoes.js
  familiaStudentId: null,
  escolaSelecionadaId: null,
  instTab: "turmas",
  histChamada: { data: "", turmaId: "", carregada: false, presencas: {}, observacoesAlunos: {}, conteudoId: "", conteudo: "", observacao: "", erro: "", mensagem: "", carregando: false, salvando: false },
  config: null,               // espelho de config/app (manutenção, aviso, módulos) — ver dev.js
  gestaoSubTab: "cadastro",   // cadastro | acessos — sub-abas dentro de "Gestão"
  finSubTab: "consultar",     // consultar | lancar (cobrança avulsa) | carne — sub-abas dentro de "Financeiro"
  finConsultaBusca: "",         // texto da busca (aluno/turma/IDALUNO) em Financeiro > Consultar
  alunosBusca: "",
  respBusca: "",
  avisosPopup: { aberto: false, itens: [], vistos: [] },   // pop-up de avisos novos (aluno/família)
  profBusca: "",
  professorTab: "calendario",
  professorChamadaData: "",
  professorRelatorios: { mes: "", data: "", registros: [], carregando: false, carregado: false, erro: "", periodo: "dia" },
  professorTurmaId: null,
  professorPresencas: {},
  professorObservacoes: {},
  professorConteudo: "",
  professorConteudosBanco: {},          // { [disciplina]: [{id, texto}] } — conteúdos do semestre, compartilhados entre turmas da mesma disciplina
  professorConteudosCarregando: false,
  professorConteudosErro: "",
  professorConteudosSalvando: false,      // cadastrando um novo conteúdo pela aba "Conteúdos"
  professorConteudosDisciplinaSelecionada: null, // disciplina escolhida na aba "Conteúdos" (independe de turma vinculada)
  professorConteudoExcluindoId: null,
  professorConteudoSelecionadoId: "",   // id do conteúdo escolhido no select da aula de hoje
  professorConteudoCadastrando: false,  // mostra o campo p/ cadastrar um conteúdo novo direto na chamada
  professorConteudoNovoTexto: "",       // texto do novo conteúdo, digitado na chamada
  professorConteudoBusca: "",           // pesquisa dentro da lista de conteúdos, na chamada
  professorConteudoTrocando: false,     // true = mostrando a pesquisa mesmo com um conteúdo já escolhido
  professorConteudoSalvando: false,       // cadastrando um novo conteúdo direto na chamada
  professorConteudoObservacao: "",      // observação geral da aula de hoje (opcional, separada da observação por aluno)
  professorRegistroErro: "",
  professorRegistroCarregando: false,     // carregando a chamada já registrada hoje, ao trocar de turma
  professorRegistroSalvando: false,       // salvando a chamada de hoje no Firestore
  professorConteudosNovoTextoGerenciar: "", // texto do novo conteúdo digitado na aba "Conteúdos"
  professorAvisoEnviado: "",
  professorRegistroSalvo: false,
  professorChamadasHoje: {},              // { [turmaId]: resumo da chamada de hoje } — alimenta "Aulas de hoje"
  professorChamadasHojeCarregando: false,
  relDia: { data: "", escolaId: "", registros: {}, carregando: false, erro: "" },   // Relatório do dia (secretaria)
  contSubTab: "lista",   // aba Conteúdos (professor e secretaria): "lista" (banco do semestre) | "turma" (o que cada turma já viu)
  contEdit: { escopo: "", id: null, texto: "", salvando: false },   // edição de um conteúdo do banco (aba Conteúdos — professor "prof" ou secretaria "inst")
  instConteudos: { profId: "", disciplina: "", banco: {}, carregando: false, erro: "", novoTexto: "", salvando: false, excluindoId: null },   // aba Conteúdos da secretaria
  relCont: { turmaId: "", registros: [], carregando: false, erro: "", busca: "", trocando: false, diaAberto: null, edit: null },   // aba "Conteúdos por turma" (professor e secretaria)

  // --- Notas & atividades (boletim) ---
  professorAvaliacaoBimestre: 1,        // 1 ou 2 — etapa escolhida na aba "Notas & atividades"
  professorAtividadesTodas: [],         // TODAS as atividades da turma selecionada (as duas etapas), carregadas do Firestore
  professorAtividadesCarregando: false,
  professorAtividadesErro: "",
  professorAtividadeEditandoId: null,   // id da atividade em edição (null = lançando uma nova)
  professorAtividadeNome: "",           // texto do campo "Atividade ou avaliação"
  professorAtividadeExcluirConfirmId: null, // id esperando o 2º toque de "Confirmar exclusão"
  professorAtividadeExcluindoId: null,
  professorNotas: {},                   // notas digitadas agora, chave `${turmaId}-${nomeAluno}`
  professorNotasSalvando: false,
  professorNotasSalvas: false,
  professorNotasErro: "",
  mobileMenuOpen: false,
  secretariaModalOpen: false,
  instituicaoMensagem: "",
  instituicaoErro: "",
  novoUsuarioRole: "aluno",       // aluno | responsavel | professor | instituicao
  novoUsuarioNome: "",
  novoUsuarioSexo: "",       // "masculino" | "feminino" — define a foto padrão (aluno/professor)
  novoUsuarioEmail: "",
  novoUsuarioSenha: "",
  novoUsuarioEmailManual: false,  // true quando a secretaria digitou o e-mail à mão (aí não sobrescrevemos)
  novoUsuarioTurma: "",
  novoUsuarioDisciplinas: [],
  novoUsuarioEscolasIds: [],      // escola(s) em que o professor dá aula (pode ser mais de uma)
  novoUsuarioContato: "",
  novoUsuarioParentesco: "",     // pai | mae | responsavel_legal (só role == responsavel)
  novoUsuarioSalvando: false,
  acessoGerado: null,             // { role, nome, email, senha, contato, nomeAluno } — último login criado em Gestão, pra enviar os acessos
  removerLoginConfirmando: false, // aba Alunos: confirmação do "remover login" em lote (Recreação)
  removerLoginRodando: false,
  alunoLoginConfirmando: false,   // ficha do aluno: confirmação do "remover login" individual
  novoUsuarioAlunosVinculados: [], // ids de alunos escolhidos (role == responsavel)
  gestaoAlunosEscola: null,        // [{id,nome,turma}] carregado sob demanda p/ vincular responsável

  // --- Professores e responsáveis (abas separadas) ---
  gestaoEquipeCarregando: false,
  gestaoEquipeEscolaId: null,      // escolaId da última carga, p/ recarregar ao trocar de unidade
  gestaoProfessores: null,         // [{id,nome,disciplinas}]
  gestaoResponsaveis: null,        // [{id,nome,contato,alunosIds,uid}]
  gestaoEquipeErro: "",

  // modal "Turmas do professor"
  profTurmasModalAberto: false,    // controla a visibilidade do modal (independe de já ter professor escolhido)
  profTurmasModalId: null,         // uid do professor aberto
  profTurmasModalNome: "",
  profTurmasModalTurmas: null,     // [{id,nome,horario,sala,disciplina,alunos:[nomes]}]
  profTurmasModalCarregando: false,
  profTurmasModalErro: "",
  profTurmasModalMensagem: "",
  profTurmaExcluindoId: null,
  profTurmaExcluirConfirmId: null,   // 1º toque na lixeira do modal de turmas do professor (secretaria)
  // modal "Transferir turma" (secretaria): { turmaIds, origemId, novoProfessorId, aPartirDe, levar, salvando, erro, resultado }
  transfTurma: null,
  professorTurmaConfirmId: null,     // professor: confirmando "Desativar turma"
  professorTurmaTrocandoId: null,    // professor: desativando/reativando agora
  professorTurmaErro: "",
  instTurmaExcluirConfirmId: null,   // secretaria: confirmando "Excluir turma" no detalhe
  instTurmaExcluindoId: null,
  instTurmasArquivadas: [],          // turmas arquivadas da unidade (ficam fora de todas as outras listas)
  instLimpezaEscolaId: null,         // unidade em que a limpeza de 30 dias já rodou nesta sessão
  instLimpezaAviso: "",
  arqAberto: false,                  // tela "Turmas arquivadas"
  arqLiberado: false,                // senha confirmada nesta abertura
  arqValidando: false,
  arqErro: "",
  arqVerId: null,
  arqConfirmaExcluirId: null,
  arqTrabalhandoId: null,
  novaTurmaNome: "",
  novaTurmaDisciplina: "",
  novaTurmaHorario: "",
  novaTurmaSala: "",
  novaTurmaAlunos: [],             // nomes de alunos escolhidos p/ a nova turma
  novaTurmaSalvando: false,

  // modal "Editar professor" (nome + disciplinas) e exclusão
  editProfessorModalAberto: false,
  editProfessorId: null,
  editProfessorNome: "",
  editProfessorSexo: "",     // "masculino" | "feminino" — foto padrão do professor
  editProfessorDisciplinas: [],
  editProfessorSalvando: false,
  editProfessorErro: "",
  editProfessorExcluindoId: null,  // uid em processo de exclusão (mostra "…" no botão da linha)

  // modal "Importar turmas" (colar texto do PDF de horários)
  importTurmasModalAberto: false,
  importTurmasTexto: "",
  importTurmasPreview: null,       // [{turmaRaw,diaRaw,horarioRaw,professorRaw,professorId,disciplina,selecionada}]
  importTurmasErro: "",
  importTurmasSalvando: false,
  importTurmasLendoPdf: false,     // true enquanto extrai o texto de dentro do PDF enviado
  importTurmasArquivoNome: "",     // nome do PDF escolhido, exibido na área de upload
  importTurmasResultado: null,     // {criadas,puladasSemProfessor,puladasDuplicadas,total}

  // modal "Alunos vinculados ao responsável"
  respModalId: null,               // id do documento em "responsaveis"
  respModalNome: "",
  respModalAlunosIds: [],          // seleção em edição
  respModalErro: "",
  respModalMensagem: "",
  respModalSalvando: false,
  respModalEditandoVinculos: false, // false = mostra só os alunos já vinculados; true = checklist completo
  respModalNomeInput: "",          // edição dos dados do responsável (modal da aba Responsáveis)
  respModalParentesco: "",
  respModalContato: "",
  respModalEmail: "",
  respModalDadosSalvando: false,
  respModalDadosErro: "",
  respModalDadosMsg: "",
  gestaoAlunosCarregando: false,
  perfilNomeInput: "",
  perfilNomeSalvando: false,
  perfilNomeErro: "",

  // "Meu perfil" > trocar a própria senha aqui mesmo (sem depender de
  // e-mail nem de desenvolvedor): pede a senha atual, confirma com o
  // Firebase e grava a nova.
  perfilSenhaTrocando: false,
  perfilSenhaErro: "",
  perfilSenhaMensagem: "",

  // "Meu perfil" > ficha pessoal (contato de emergência, endereço,
  // aniversário, alergias…). Vale pra professor e pra equipe.
  // Fica em usuarios/{uid}.ficha. fichaForm é o rascunho do formulário.
  perfilSubTab: "dados",     // dados | senha | ficha | manuais — sub-abas de "Meu perfil"
  manuaisAbertos: {},       // grupos de manuais expandidos em "Meu perfil" (chave = categoria)
  fichaForm: null,
  fichaSalvando: false,
  fichaErro: "",
  fichaMensagem: "",
  // Ficha do ALUNO (alunos/{id}.ficha) — preenchida pelo próprio aluno (login),
  // pelo responsável, ou só pelo responsável na Recreação. Rascunho por aluno.
  alunoFicha: { alunoId: null, form: null, salvando: false, erro: "", mensagem: "" },

  // Professor > aba "Turmas": turma com a lista de alunos aberta
  professorTurmaDetalheId: null,

  // Secretaria > Professores > "Ver ficha" (só leitura)
  fichaModalAberto: false,
  fichaModalNome: "",
  fichaModalEmail: "",
  fichaModalDisciplinas: [],
  fichaModalCarregando: false,
  fichaModalErro: "",
  fichaModalDados: null,

  // Gestão > sub-aba "Senhas & acessos"
  gestaoAcessosBusca: "",
  gestaoAcessosGrupo: "todos",    // todos | alunos | professores | responsaveis | semlogin
  geracaoLoteConfirmando: false,  // aba Senhas & acessos > Sem login: confirmação do "gerar login de todos"
  geracaoLoteRodando: false,
  geracaoLoteProgresso: "",       // texto "3 de 20…"
  geracaoLoteResultado: null,     // { criados: [{nome,tipo,email,senha}], falhas: [{nome,motivo}] }

  // modal "Gerenciar acesso de {pessoa}" — troca de senha e exclusão
  acessoModalAberto: false,
  acessoTipo: "",                 // aluno | professor | responsavel
  acessoDocId: null,              // id do documento (alunos/{id} ou responsaveis/{id}); p/ professor é o próprio uid
  acessoUid: null,                // uid no Firebase Authentication (pode ser null se a pessoa não tem login)
  acessoNome: "",
  acessoEmail: "",                // e-mail de acesso conhecido (pode estar vazio em cadastros antigos)
  acessoSenhaSugerida: "",        // senha provisória já sugerida ao abrir quem está sem login
  acessoStatus: {},               // uid -> { entrou, ultimoAcesso } (vem da função statusAcessoUsuarios)
  acessoStatusCarregadoEm: 0,     // 0 = ainda não conferiu quem já entrou
  acessoStatusCarregando: false,
  acessoStatusErro: "",
  acessoPreparandoId: null,       // id de quem está tendo a senha gerada pra envio
  acessoEnvioErro: "",
  acessoDefinindoSenha: false,
  acessoCriandoLogin: false,
  acessoExcluindo: false,
  acessoConfirmandoExclusao: false,
  acessoErro: "",
  acessoMensagem: "",

  // aba "Senhas e login" — senhas guardadas em credenciais/{uid}
  senhasLoginCreds: null,         // uid -> { senha, email, nome, tipo, ... } (null = ainda não carregou)
  senhasLoginEscolaId: null,
  senhasLoginCarregando: false,
  senhasLoginErro: "",
  senhasLoginGrupo: "todos",      // todos | alunos | responsaveis | semlogin | semsenha
  senhasLoginBusca: "",
  senhasLoginEsqueci: "",         // texto digitado em "Esqueci a senha"
  senhasLoginConsulta: "",        // consulta aplicada (depois de tocar em Localizar)
  senhasLoginVisiveis: {},        // uid -> true quando a senha está à mostra
  buscaModulo: "",                // texto da busca de módulos/funcionalidades (professor e secretaria)
  buscaModuloPopup: false,        // abre o popup de comando rápido por caminho/módulo
  buscaModuloComando: "",        // texto digitado no popup de comando rápido
  senhasLoginLiberadaAte: 0,      // timestamp (ms) até quando a lista completa está liberada (0 = bloqueada)
  senhasLoginPedindoSenha: false, // mostrando o campo "digite sua senha" para liberar a lista completa
  senhasLoginSenhaErro: "",
  senhasLoginVerificando: false,
  senhasLoginPreparando: null,    // uid que está tendo a senha gerada
  senhasLoginMsg: null,           // { tipo: "ok" | "erro", texto }
  senhasLoteConfirmando: false,
  senhasLoteAlvo: "semsenha",      // semsenha | padrao — quem o lote vai recriar
  senhasLoteRodando: false,
  senhasLoteProgresso: "",
  senhasLoteResultado: null,      // { ok, falhas: [{nome, motivo}] }

  // aba "Alunos" da instituição — lista carregada direto da coleção `alunos`
  // (com id de verdade, ao contrário do array resumido salvo em escolas/{id}.alunos)
  instAlunos: null,               // [{id,nome,turma,contato,...}] ou null se ainda não carregou
  gerandoIdAluno: false,          // true enquanto o botão "Gerar IDALUNO" está processando os pendentes
  instAlunosEscolaId: null,        // escola a que a lista carregada pertence
  instAlunosCarregando: false,
  instAlunosErro: "",

  // aba "Turmas" — turmas de verdade (coleção "turmas"), não o array
  // estático que vinha dentro do documento da escola.
  instTurmas: null,                // [{id,nome,horario,sala,disciplina,professorId,alunos:[nomes]}] ou null
  instTurmasEscolaId: null,        // escola a que a lista carregada pertence
  instTurmasCarregando: false,
  instTurmasErro: "",
  turmaDetalheId: null,            // id da turma aberta no modal de detalhe (lista de alunos)

  // aba "Estatísticas" — presença/frequência de cada turma, calculada em
  // cima da chamada de verdade (coleção "registrosAula"), uma vez que a
  // escola tenha usado a chamada pelo menos algumas vezes.
  instFrequencia: null,            // { [turmaId]: {presentesHoje,totalHoje,temRegistroHoje,frequencia} } ou null
  instFrequenciaEscolaId: null,
  instFrequenciaCarregando: false,
  instFrequenciaErro: "",

  // Contratos salvos no sistema (PDF guardado) — ver "Contratos guardados no sistema"
  contratosInst: { escolaId: null, itens: [], carregando: false, carregado: false, erro: "" },  // equipe: todos da unidade
  contratosFam: {},                     // responsável: { [alunoId]: { itens, carregando, carregado, erro } }
  contratosGerados: { escolaId: null, itens: [], carregando: false, carregado: false, erro: "" },  // backup dos contratos gerados pelo sistema
  contratoUpStatus: "pendente",         // situação dos PDFs que a secretaria vai anexar na ficha
  contratoUpEnviando: false,
  contratoUpMsg: "",
  contratoUpErro: "",
  contratoOcupado: {},                  // { [contratoId]: true } enquanto envia/atualiza
  contratoVis: null,                    // visualizador de contrato dentro do app
  contratoGuia: null,                   // responsável: passo a passo de assinatura pelo gov.br ({ id })

  // ficha do aluno (modal aberto ao clicar num aluno da lista)
  alunoDetalheId: null,
  alunoModalAba: "dados",     // aba aberta na ficha do aluno: dados | turmas | financeiro | responsaveis | saude | acesso
  alunoDetalheNomeInput: "",
  alunoDetalheContatoInput: "",
  alunoDetalheSexoInput: "",   // "masculino" | "feminino" — foto padrão do aluno
  alunoDetalheSalvandoContato: false,
  alunoDetalheMensagem: "",
  alunoDetalheErro: "",
  alunoExcluirConfirmando: false,
  alunoExcluindo: false,

  // financeiro da ficha do aluno (aba "Financeiro" dentro do modal) —
  // mensalidades lançadas à mão pela secretaria, sem ligação com contrato
  alunoFinCompetencia: "",
  alunoFinValor: "",
  alunoFinVencimento: "",
  alunoFinForma: "boleto",           // boleto | pix | cartao | dinheiro — forma de pagamento esperada da cobrança sendo lançada
  alunoFinPixTipo: "copiaCola",      // copiaCola | chaveEscola — só quando alunoFinForma === "pix"
  alunoFinBoletoComPix: false,       // quando alunoFinForma === "boleto": também oferece Pix copia e cola?
  alunoFinLinkCartao: "",            // link de pagamento — só quando alunoFinForma === "cartao"
  alunoFinPix: "",                   // código Pix copia-e-cola da cobrança sendo lançada (opcional)
  alunoFinCodigoBarras: "",          // código de barras/linha digitável do boleto (opcional)
  alunoFinBoletoArquivo: null,       // { nome, dados } depois de ler o PDF escolhido, ou null
  alunoFinBoletoLendo: false,
  alunoFinSalvando: false,
  alunoFinErro: "",
  alunoFinMensagem: "",

  // Aba "Financeiro" (visão geral da escola) > lançar cobrança direto
  // por ali, sem precisar abrir a ficha do aluno primeiro.
  finCobrancaAberto: false,
  finCobrancaAlunoId: "",
  estPeriodo: "mes",            // mes | 30 | 90 | ano — período das Estatísticas
  alunoSitSituacao: "ativo",    // ficha do aluno > "Situação na escola"
  alunoSitMatricula: "",
  alunoSitData: "",
  alunoSitMotivo: "",
  alunoSitSalvando: false,
  alunoSitErro: "",
  alunoSitMensagem: "",
  alunoCancelConfirmando: false,   // ficha do aluno > "Cancelar matrícula"
  alunoCancelMotivo: "",
  alunoCancelando: false,
  alunosMostrarCancelados: false,  // aba Alunos: mostra também os cancelados
  terminoModal: { aberto: false, alunoId: "", alunoNome: "", matId: "", curso: "", termino: "", salvando: false, erro: "" },  // "Informar término do contrato"
  avisoVencDispensado: false,      // aviso de contratos vencendo: fechado nesta sessão
  renovCancelandoId: "",           // aluno sendo cancelado por falta de renovação
  renovDesfazendo: "",             // id da matrícula cuja última renovação está sendo desfeita
  renovDesfazMsg: "",
  renovDesfazErro: "",
  finStatusSalvandoId: "",      // id da cobrança que está sendo alternada pendente/pago (Financeiro > Consultar boletos)
  finStatusErro: "",
  finCobrancaBusca: "",         // texto digitado na busca de aluno (Financeiro > Lançar cobrança)
  finCobrancaCompetencia: "",
  finCobrancaValor: "",
  finCobrancaVencimento: "",
  finCobrancaForma: "boleto",        // boleto | pix | cartao | dinheiro — forma de pagamento esperada da cobrança sendo lançada
  finCobrancaPixTipo: "copiaCola",   // copiaCola | chaveEscola — só quando finCobrancaForma === "pix"
  finCobrancaBoletoComPix: false,    // quando finCobrancaForma === "boleto": também oferece Pix copia e cola?
  finCobrancaLinkCartao: "",         // link de pagamento — só quando finCobrancaForma === "cartao"
  finCobrancaPix: "",
  finCobrancaCodigoBarras: "",
  finCobrancaBoletoArquivo: null,    // { nome, dados }
  finCobrancaBoletoLendo: false,
  finCobrancaSalvando: false,
  finCobrancaErro: "",
  finCobrancaMensagem: "",
  // Financeiro > Lançar cobrança > Importar carnê
  finCarneArquivo: null,             // File do carnê escolhido
  finCarneBoletos: null,             // [{ codigoBarras, valor, vencimento, pix }] lidos do PDF
  finCarneAvisos: [],
  finCarneLendo: false,
  finCarneProgresso: "",
  finCarneSalvando: false,
  finCarneErro: "",
  finCarneMensagem: "",
  boletoBaixando: "",                // arquivoId do carnê que está sendo baixado

  // responsáveis vinculados ao aluno aberto na ficha + form de novo responsável
  alunoRespVinculados: null,
  alunoRespCarregando: false,
  alunoRespNome: "",
  alunoRespContato: "",
  alunoRespParentesco: "",
  alunoRespSalvando: false,
  alunoRespErro: "",
  alunoRespMensagem: "",

  // aba "Aniversários"
  aniversarioMes: String(new Date().getMonth() + 1),  // "1".."12" ou "todos"
  aniversarioMsgs: null,            // { aluno, responsavel, professor } salvos da unidade ({} = usar padrão)
  aniversarioMsgsEscolaId: null,
  aniversarioMsgModalAberto: false,
  aniversarioMsgRascunho: null,
  aniversarioMsgSalvando: false,
  aniversarioMsgErro: "",
  aniversarioAviso: "",

  alunoDetalheNascimentoInput: "",
  // ficha do aluno > seção "Turmas"
  alunoTurmaSelecionada: "",       // id da turma escolhida no seletor, ainda não adicionada
  alunoTurmaSalvando: false,
  alunoTurmaErro: "",
  alunoTurmaMensagem: "",

  // Aba "Contratos" — formulário do contrato que vai ser gerado.
  // Todo o conteúdo (modelos por CNPJ, cláusulas, cálculo das parcelas)
  // mora em contratos.js; aqui fica só o que o formulário digitou.
  contrato: contratoEstadoInicial(),

  // Aba "Contratos" — sub-abas: gerar | pendentes | renovar | novo-curso
  contratosTab: "gerar",
  renovacao: renovacaoEstadoInicial(),   // janela "Renovar contrato"
  renovFiltro: "atencao",                // "atencao" (vencidos e a vencer) | "todos"
  renovBusca: "",
  novoCursoBusca: "",
  // Cópia local dos contratos (pasta do computador + IndexedDB) — ver contratos-local.js
  contratoLocal: { carregado: false, carregando: false, total: 0, bytes: 0, pasta: "", suportado: true, msg: "" },

  // Aba "Contratos" > "Importar contratos": lê vários
  // PDFs de uma vez, tenta reconhecer os dados de cada um e mostra uma
  // prévia editável antes de gravar qualquer coisa no banco.
  importContratosModalAberto: false,
  importContratosLendo: false,          // true enquanto extrai texto de algum PDF
  importContratosOcrAndamento: "",       // andamento do OCR (PDF escaneado)
  importContratosLeitura: { feito: 0, total: 0, pg: 0, paginas: 0 }, // alimenta a barra de % da leitura
  importContratosFimNaoVisto: false,    // terminou a importação com a janela fechada: o aviso flutuante fica verde até a pessoa abrir
  importContratosDuplicados: 0,         // quantos PDFs foram ignorados por já estarem na lista
  importContratosItens: [],             // [{ id, arquivoNome, contrato, avisos, selecionado, criarAcesso, status, erro }]
  importContratosSalvando: false,
  importContratosProgresso: { feito: 0, total: 0 },
  importContratosResumo: null,          // { criados, atualizados, comLogin, pendentes, erros }

  // Contratos pendentes de assinatura: PDF escolhido pra enviar (só na
  // memória da aba — não é gravado em lugar nenhum) e recado do último envio.
  contratoArquivosEnvio: {},            // { [alunoId]: File }
  contratoEnvioMsg: {},                 // { [alunoId]: "texto" }

  // --- Certificados (aba "Certificados") ---
  // Lado da secretaria/professor: escolhe a turma, vê os alunos dela e
  // anexa/edita o certificado (link do Drive) de cada um, módulo a módulo.
  certTurmaId: null,               // turma escolhida na aba
  certLista: null,                 // [{id, alunoNome, modulo, link, ...}] da turma escolhida, ou null se não carregou
  certListaTurmaId: null,          // turma a que certLista pertence
  certCarregando: false,
  certErro: "",
  certFormAlunoNome: null,         // aluno com o formulário de "novo certificado" aberto
  certFormLivro: "",
  certFormAno: "",                 // ano escolhido no formulário (padrão: ano atual)
  certFormLink: "",
  certFormErro: "",
  certSalvando: false,
  certExcluirConfirmId: null,      // id esperando o 2º toque de "Confirmar exclusão"
  certExcluindoId: null,

  // Lado do aluno/responsável: mesmo padrão de cache do boletim (por alunoId)
  certificados: { cache: {} },     // { cache: { [alunoId]: { registros, carregando, erro, carregadoEm } } }
};

const app = document.getElementById("app");

/* ------------------------------------------------------------------
   Aba "Horários" (professor e secretaria). Toda a tela, os formulários e
   a gravação no Firestore ficam em horarios.js; aqui só entregamos o que
   ele precisa do resto do app.
   ------------------------------------------------------------------ */
/* Aba "Suporte" (aluno, responsável e professor): manuais + formulário que abre o WhatsApp da secretaria. */
const suporte = criarSuporte({ state, render, ICONS, escapeHtml, SECRETARIA_WHATSAPP, whatsappLinkComTexto });

/* ------------------------------------------------------------------
   Edubug — assistente virtual do Educa+ (ver edubug.js). Roda inteiro
   no navegador: sem IA externa, sem servidor, sem custo.
   ------------------------------------------------------------------ */
const edubug = criarEdubug({
  state, escapeHtml, SECRETARIA_WHATSAPP, whatsappLinkComTexto,
  aniversarios: () => edubugAniversarios(),            // lembrete 🎂 (só a equipe)
  enviarParabens: (d) => enviarParabensComLogo(d),     // mesmo envio da aba Aniversários (texto + cartão com a logo)
  contexto: () => edubugContexto(),
  manuais: () => edubugManuais(),
  executar: (acao) => edubugExecutar(acao),
});

/* O que o Edubug precisa saber de quem está logado (nada sensível). */
function edubugContexto(){
  const tela = state.screen;
  const papel = tela === "familia" ? "responsavel" : tela;
  const aba = tela === "aluno" ? state.alunoTab
    : tela === "familia" ? state.familiaTab
    : tela === "professor" ? state.professorTab
    : tela === "instituicao" ? state.instTab : "";
  let aluno = null;
  if(tela === "aluno") aluno = state.data.aluno;
  else if(tela === "familia") aluno = (state.data.familiaAlunos || []).find(a => a.id === state.familiaStudentId) || (state.data.familiaAlunos || [])[0] || null;
  const escolaId = aluno?.escolaId
    || (tela === "professor" ? (state.data.professorTurmas || [])[0]?.escolaId : state.escolaSelecionadaId)
    || "";
  return {
    papel, aba,
    nome: state.perfil?.nome || state.data.professorNome || "",
    aluno: aluno?.nome || "", turma: aluno?.turma || "", escolaId,
  };
}

/* Os manuais que o Edubug consulta: os MESMOS que a pessoa já vê no app
   (aba Suporte e "Meu perfil"). Manual novo nesses catálogos = Edubug já sabe. */
function edubugManuais(){
  const papel = state.screen === "familia" ? "responsavel" : state.screen;
  const doSuporte = papel === "instituicao" ? [] : suporte.manuais(papel);
  const daEquipe = papel === "instituicao" ? MANUAIS_INSTITUICAO
    : papel === "professor" ? MANUAIS_INSTITUICAO.filter(m => m.professor) : [];
  return [...doSuporte, ...daEquipe];
}

/* Aniversariantes para o Edubug lembrar (só a EQUIPE da escola, que é quem tem as datas e os
   contatos). Usa as mesmas listas e o mesmo destino da aba "Aniversários" (aluno -> WhatsApp dele,
   senão responsável vinculado; professor -> WhatsApp da ficha) e o mesmo texto de parabéns.
   Só lê o que a aba já carregou: não faz consulta nova ao banco. */
function edubugAniversarios(){
  if(state.screen !== "instituicao") return [];
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const itens = [];
  const juntarItem = (a, ehProfessor) => {
    if(!/^\d{4}-\d{2}-\d{2}$/.test(a.nascimento || "")) return;
    const [ano, mes, dia] = a.nascimento.split("-").map(Number);
    const idade = hoje.getFullYear() - ano;
    let prox = new Date(hoje.getFullYear(), mes - 1, dia);
    if(prox < hoje) prox = new Date(hoje.getFullYear() + 1, mes - 1, dia);
    const diasFaltam = Math.round((prox - hoje) / 86400000);
    const ehHoje = dia === hoje.getDate() && mes === hoje.getMonth() + 1;
    let destino = null;
    if(ehProfessor){
      const numero = telefoneValido(a.telefone);
      if(numero) destino = { quem: "professor", quemNome: a.nome, numero, texto: textoAniversario("professor", { nome: primeiroNome(a.nome), idade }) };
    } else {
      const d = destinoDoParabens({ ...a, idade });
      if(d) destino = { quem: d.tipo, quemNome: d.nome, numero: d.numero, texto: d.texto };
    }
    itens.push({
      id: String(a.id || a.uid || a.email || a.nome),
      nome: a.nome, primeiro: primeiroNome(a.nome),
      tipo: ehProfessor ? "professor" : "aluno",
      detalhe: ehProfessor ? (a.disciplinas || []).join(", ") : (a.turma || ""),
      dia, mes, idade, diasFaltam, ehHoje, destino,
    });
  };
  (state.instAlunos || []).forEach(a => juntarItem(a, false));
  (state.gestaoProfessores || []).forEach(a => juntarItem(a, true));
  return itens.sort((a, b) => (a.diasFaltam - b.diasFaltam) || a.nome.localeCompare(b.nome));
}

/* Ações do Edubug que mexem no banco. Só rodam depois do "Confirmar" do cartão
   (registrar_chamada e anexar_observacao) ou são só leitura (ultima_chamada).
   Executa a chamada que o professor CONFIRMOU no cartão do Edubug.
   Faz exatamente o que o botão "Registrar chamada" da aba Aulas faz
   (registrosAula + cópia por aluno em presencasAluno), então o
   calendário e o boletim das famílias continuam certos. */
async function edubugExecutar(acao){
  if(acao.tipo === "consultar_chamadas") return edubugConsultarChamadas(acao);
  if(acao.tipo === "ultima_chamada") return edubugUltimaChamada(acao);
  if(acao.tipo === "anexar_observacao") return edubugAnexarObservacao(acao);
  if(acao.tipo === "registrar_lacuna") return edubugRegistrarLacuna(acao);
  if(acao.tipo === "listar_lacunas") return edubugListarLacunas();
  if(acao.tipo === "resumo_pendencias") return edubugResumoPendencias();
  if(acao.tipo !== "registrar_chamada") return { ok: false, mensagem: "Não sei executar essa ação." };
  const d = acao.dados || {};
  const turma = (state.data.professorTurmas || []).find(t => t.id === d.turmaId);
  if(!turma) return { ok: false, mensagem: "Não achei essa turma na sua lista. Recarregue a página e tente de novo." };

  const nomes = turma.alunos || [];
  const citados = [...(d.faltas || []), ...(d.justificadas || [])];
  if(citados.some(n => !nomes.includes(n))) return { ok: false, mensagem: "A lista de alunos da turma mudou. Refaça a chamada." };
  const conteudoTexto = String(d.conteudo || "").trim();
  if(!conteudoTexto) return { ok: false, mensagem: "Faltou o conteúdo da aula." };

  const data = dataDeHojeISO();
  const disciplina = turma.disciplina;
  const uid = state.authUser.uid;

  // Conteúdo: reaproveita o do banco do semestre se for igual; senão cadastra.
  const norm = (t) => String(t || "").trim().toLowerCase();
  const conteudos = await getDocs(query(collection(db, "conteudos"), where("professorId", "==", uid)));
  let conteudoId = "";
  conteudos.docs.forEach(c => {
    const v = c.data();
    if(!conteudoId && v.disciplina === disciplina && norm(v.texto) === norm(conteudoTexto)) conteudoId = c.id;
  });
  if(!conteudoId) conteudoId = await criarConteudoNoBanco(disciplina, conteudoTexto);

  // Se já havia chamada hoje, mantém as observações por aluno que o professor tinha escrito.
  const antes = await getDoc(doc(db, "registrosAula", `${turma.id}_${data}`));
  const antigo = antes.exists() ? antes.data() : {};
  // Observações por aluno: mantém as que já existiam e soma as que o professor anexou no Edubug.
  const observacoesAlunos = { ...(antigo.observacoesAlunos || {}) };
  Object.keys(d.observacoesAlunos || {}).forEach(n => {
    const v = String(d.observacoesAlunos[n] || "").trim().slice(0, 600);
    if(nomes.includes(n) && v) observacoesAlunos[n] = v;
  });
  const observacao = String(d.observacao || antigo.observacao || "").trim().slice(0, 1200);

  const presencas = {};
  nomes.forEach(n => {
    presencas[n] = (d.faltas || []).includes(n) ? "falta" : (d.justificadas || []).includes(n) ? "justificada" : "presente";
  });

  await setDoc(doc(db, "registrosAula", `${turma.id}_${data}`), {
    turmaId: turma.id, professorId: uid, escolaId: turma.escolaId, disciplina, data,
    conteudoId, conteudoTexto, observacao, presencas, observacoesAlunos,
    turmaNome: turma.nome || "", professorNome: state.data.professorNome || "",
    registradoEm: new Date().toISOString(),
  });

  state.professorChamadasHoje[turma.id] = resumoDeRegistro({
    turmaId: turma.id, professorId: uid, professorNome: state.data.professorNome || "",
    conteudoTexto, observacao, presencas, registradoEm: new Date().toISOString(),
  });

  let aviso = "";
  try {
    await sincronizarCalendarioDaChamada(turma, presencas, observacoesAlunos, disciplina);
  } catch(err){
    console.error("Edubug: erro ao atualizar o calendário dos alunos:", err?.code, err);
    aviso = " Atenção: o calendário dos alunos não atualizou agora; avise o suporte técnico.";
  }

  // Se a turma estiver aberta na aba Aulas, recarrega pra tela refletir a chamada.
  if(state.professorTurmaId === turma.id) carregarRegistroDoDia(turma); else render();
  return { ok: true, mensagem: `Chamada de ${turma.nome} salva!${aviso}` };
}

/* Edubug — o que as pessoas perguntaram e ele não soube responder (ajuda a decidir o que ensinar).
   Grava só: tipo, a frase digitada (até 200 letras), perfil, unidade e data — sem nome nem e-mail.
   Precisa da regra "edubugLacunas" no firestore.rules (ver firestore-edubug.rules.txt). Se a regra
   ainda não existir, o Edubug segue funcionando e guarda só no navegador. */
async function edubugRegistrarLacuna(acao){
  const d = acao.dados || {};
  if(!["nao-achou", "sem-guia", "detalhes", "resolveu"].includes(d.tipo)) return { ok: false };
  await addDoc(collection(db, "edubugLacunas"), {
    tipo: d.tipo,
    texto: String(d.texto || "").slice(0, 200),
    papel: String(d.papel || "").slice(0, 20),
    escolaId: String(d.escolaId || "").slice(0, 60),
    em: new Date().toISOString(),
  });
  return { ok: true };
}

/* Só a equipe consegue ler (a regra do Firestore também confere). */
async function edubugListarLacunas(){
  if(state.screen !== "instituicao") return { ok: false };
  const snap = await getDocs(query(collection(db, "edubugLacunas"), orderBy("em", "desc"), limit(400)));
  return { ok: true, itens: snap.docs.map(d => d.data()) };
}

/* Edubug — números que já estão na tela (não vai ao banco): contratos aguardando assinatura.
   Mesma conta do card "Aguardando assinatura" da aba Contratos. Devolve null se a lista ainda
   não foi carregada, pra o Edubug não inventar número. */
function edubugResumoPendencias(){
  const c = state.contratosInst;
  const alunos = state.instAlunos || [];
  if(state.screen !== "instituicao" || !c || !c.carregado || !alunos.length) return { ok: true, contratosPendentes: null };
  const salvos = c.itens || [];
  let n = 0;
  alunos.forEach(a => {
    const pend = salvos.filter(m => m.alunoId === a.id && m.status === "pendente");
    if(pend.length) n += pend.length;
    else if(a.contratoStatus === "pendente") n += 1;
  });
  return { ok: true, contratosPendentes: n };
}

/* Edubug — CONSULTA (só leitura): como estão as chamadas de um dia.
   Professor: as turmas dele. Equipe: as turmas da unidade selecionada.
   Mesma fonte do "Relatório do dia" (registrosAula + horários do dia), então
   o Edubug responde direto o que a pessoa teria que ir procurar na aba. */
async function edubugConsultarChamadas(acao){
  const tela = state.screen;
  if(tela !== "professor" && tela !== "instituicao") return { ok: false, mensagem: "Essa consulta é só para professores e equipe." };
  const hoje = dataDeHojeISO();
  const data = /^\d{4}-\d{2}-\d{2}$/.test(String(acao.data || "")) ? acao.data : hoje;

  let turmas = [];
  const docs = {};
  if(tela === "professor"){
    turmas = state.data.professorTurmas || [];
    const snaps = await Promise.all(turmas.map(t => getDoc(doc(db, "registrosAula", `${t.id}_${data}`)).catch(() => null)));
    snaps.forEach((snap, i) => { if(snap && snap.exists()) docs[turmas[i].id] = snap.data(); });
  } else {
    const escolaId = state.escolaSelecionadaId;
    if(!escolaId) return { ok: false, mensagem: "Escolha a unidade primeiro." };
    if(state.instTurmas === null || state.instTurmasEscolaId !== escolaId) await carregarTurmasDaInstituicao(escolaId);
    turmas = state.instTurmas || [];
    const snaps = await getDocs(query(collection(db, "registrosAula"), where("escolaId", "==", escolaId), where("data", "==", data)));
    snaps.forEach(d => { const x = d.data(); if(x.turmaId) docs[x.turmaId] = x; });
  }

  // Aulas previstas no dia (horário fixo + remarcações). Se os horários não carregarem, segue sem eles.
  let previstas = null;
  try {
    await horarios.preparar();
    if(horarios.pronto()){
      previstas = new Map();
      horarios.aulasDoDia(data).filter(o => AULA_OK.includes(o.status)).forEach(o => {
        if(!previstas.has(o.turma.id)) previstas.set(o.turma.id, { ...o, faixas: [] });
        previstas.get(o.turma.id).faixas.push(`${o.inicio}${o.fim ? "–" + o.fim : ""}`);
      });
    }
  } catch(err){
    console.warn("Edubug: horários indisponíveis na consulta:", err?.code || err);
    previstas = null;
  }

  const nomeProf = (t) => tela === "professor"
    ? (state.data.professorNome || "")
    : ((state.gestaoProfessores || []).find(p => p.id === t.professorId)?.nome || t.professorNome || "");

  const lista = turmas.map(t => {
    const x = docs[t.id] || null;
    const presencas = x?.presencas || {};
    const reg = x ? {
      ...resumoDeRegistro(x),
      justificadasNomes: Object.keys(presencas).filter(n => presencas[n] === "justificada").sort((a, b) => a.localeCompare(b, "pt-BR")),
      presencas, observacoesAlunos: x.observacoesAlunos || {},
    } : null;
    const aula = previstas ? previstas.get(t.id) : null;
    let st;
    if(reg) st = "feita";
    else if(previstas) st = aula ? statusChamadaDaAula(aula, null, data) : "sem-aula";
    else st = data < hoje ? "atrasada" : "sem-registro";
    return {
      id: t.id, nome: t.nome || "Turma", disciplina: t.disciplina || "",
      professor: x?.professorNome || nomeProf(t), horario: aula ? aula.faixas.join(" · ") : "",
      alunos: t.alunos || [], st, reg,
    };
  });
  return { ok: true, data, hoje, horariosOk: !!previstas, turmas: lista };
}

/* Edubug — "repetir a última aula": só LEITURA. Devolve a aula anterior mais recente
   desta turma (presenças + conteúdo) pro Edubug usar de base na chamada de hoje. */
async function edubugUltimaChamada(acao){
  const turma = (state.data.professorTurmas || []).find(t => t.id === acao.turmaId);
  if(!turma) return { ok: false, mensagem: "Não achei essa turma na sua lista. Recarregue a página e tente de novo." };
  const snaps = await getDocs(query(collection(db, "registrosAula"),
    where("turmaId", "==", turma.id), where("professorId", "==", state.authUser.uid)));
  const hoje = dataDeHojeISO();
  const anteriores = snaps.docs.map(d => d.data()).filter(x => x.data && x.data < hoje)
    .sort((a, b) => b.data.localeCompare(a.data));
  if(!anteriores.length) return { ok: false, mensagem: "Ainda não achei uma aula anterior dessa turma. Vamos marcar do zero:" };
  const r = anteriores[0];
  return { ok: true, registro: { data: r.data, conteudoTexto: r.conteudoTexto || "", presencas: r.presencas || {} } };
}

/* Edubug — anexa uma observação (da aula ou de um aluno) à chamada de HOJE que já foi salva.
   Soma ao que já estava escrito, nunca apaga. Reflete no calendário do aluno/responsável. */
async function edubugAnexarObservacao(acao){
  const d = acao.dados || {};
  const turma = (state.data.professorTurmas || []).find(t => t.id === d.turmaId);
  if(!turma) return { ok: false, mensagem: "Não achei essa turma na sua lista. Recarregue a página e tente de novo." };
  const texto = String(d.texto || "").trim().slice(0, 600);
  if(!texto) return { ok: false, mensagem: "Faltou o texto da observação." };

  const data = dataDeHojeISO();
  const ref = doc(db, "registrosAula", `${turma.id}_${data}`);
  const snap = await getDoc(ref);
  if(!snap.exists()) return { ok: false, mensagem: "Essa turma ainda não tem chamada hoje. Faça a chamada primeiro." };
  const reg = snap.data();
  const soma = (antes) => { const a = String(antes || "").trim(); return (a ? `${a}\n${texto}` : texto).slice(0, 1200); };

  let aviso = "", mensagem;
  if(d.alvo){
    if(!(turma.alunos || []).includes(d.alvo)) return { ok: false, mensagem: "Esse aluno não está mais na turma. Recarregue a página e tente de novo." };
    const observacoesAlunos = { ...(reg.observacoesAlunos || {}) };
    observacoesAlunos[d.alvo] = soma(observacoesAlunos[d.alvo]);
    await updateDoc(ref, { observacoesAlunos });
    try {
      await sincronizarCalendarioDaChamada(turma, reg.presencas || {}, observacoesAlunos, reg.disciplina || turma.disciplina);
    } catch(err){
      console.error("Edubug: erro ao atualizar o calendário dos alunos:", err?.code, err);
      aviso = " Atenção: o calendário do aluno não atualizou agora; avise o suporte técnico.";
    }
    mensagem = `Observação sobre ${d.alvo} anexada à chamada de ${turma.nome}.${aviso}`;
  } else {
    const observacao = soma(reg.observacao);
    await updateDoc(ref, { observacao });
    if(state.professorChamadasHoje[turma.id]) state.professorChamadasHoje[turma.id].observacao = observacao;
    mensagem = `Observação da aula anexada à chamada de ${turma.nome}.`;
  }

  if(state.professorTurmaId === turma.id) carregarRegistroDoDia(turma); else render();
  return { ok: true, mensagem };
}

/* Solicitações: avisos gerais da equipe para as famílias (ver solicitacoes.js) */
const solicitacoes = criarSolicitacoes({
  state, render, ICONS, escapeHtml, formatarDataBr, dataDeHojeISO,
  db, collection, doc, addDoc, updateDoc, deleteDoc, getDocs, query, where,
  abrirAbaFamilia: (key) => solicitacaoAbrirAba(key),
  abaFamiliaDisponivel: (key) => solicitacaoAbaDisponivel(key),
});

/* Quem lê as solicitações: "responsavel" (tela da família) ou "aluno". */
function solicitacaoPerfilAtual(){
  return state.screen === "aluno" ? "aluno" : "responsavel";
}
function solicitacaoEscolasDaFamilia(){
  const alunos = state.screen === "aluno"
    ? (state.data.aluno ? [state.data.aluno] : [])
    : (state.data.familiaAlunos || []);
  return [...new Set(alunos.map(a => a.escolaId).filter(Boolean))];
}
function solicitacaoAbaDisponivel(key){
  if(key === "comunicados") return true;
  if(state.screen === "aluno"){
    if(key === "ficha") return !ehTurmaDeRecreacao(state.data.aluno?.turma);
    return ["aval", "calendario"].includes(key);
  }
  return ["contratos", "financeiro", "ficha", "aval", "calendario"].includes(key);
}
function solicitacaoAbrirAba(key){
  if(!solicitacaoAbaDisponivel(key)) return;
  state.mobileMenuOpen = false;
  state.cal.diaAberto = null;
  if(state.screen === "aluno"){
    state.alunoTab = key;
  } else {
    state.familiaTab = key;
    state.alunoFicha.erro = ""; state.alunoFicha.mensagem = "";
  }
  render();
  if(state.screen !== "aluno" && key === "contratos") carregarContratosDoAluno(state.familiaStudentId);
  else if(key === "calendario") carregarCalendarioDoAluno(calAlunoAtual());
  else if(key === "aval"){ state.aval.instOk = false; state.aval.instErro = ""; carregarAvaliacoesDoAluno(calAlunoAtual()); }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* Painel do desenvolvedor + config remota (manutenção, avisos, módulos) — ver dev.js */
const dev = criarDev({ state, render, db, doc, setDoc, onSnapshot, collection, query, orderBy, limit, getDocs, addDoc, ICONS, escapeHtml });
dev.iniciarConfig();

const horarios = criarHorarios({
  state, db, render,
  fs: { doc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs, getDoc },
  ICONS, escapeHtml,
  cursosDaEscola, todosOsCursos: TODOS_OS_CURSOS,
  salasDaEscola: (escolaId) => cursosCfg.salasDaEscola(escolaId),   // sugestões no campo "Sala" (ver cursos.js)
  // itens do calendário (sem aula, avisos) — os mesmos que a aba Calendário já carrega
  eventosCalendario: () => state.screen === "professor"
    ? state.cal.prof.eventos
    : (state.cal.inst.cache[state.escolaSelecionadaId]?.eventos || []),
  carregarEventosCalendario: (forcar = false) => state.screen === "professor"
    ? carregarEventosDoProfessor(forcar)
    : carregarEventosDaInstituicao(state.escolaSelecionadaId, forcar),
  garantirTurmas: () => garantirTurmasDaUnidade(),
  // secretaria trocou o professor ao editar a turma -> modal de transferência (chamadas vão junto)
  abrirTransferencia: (turmaIds, origemId, novoProfessorId) => abrirTransferenciaDeTurmas(turmaIds, origemId, novoProfessorId),
  garantirEquipe: () => {
    const id = state.escolaSelecionadaId;
    if(id && (state.gestaoProfessores === null || state.gestaoEquipeEscolaId !== id) && !state.gestaoEquipeCarregando){
      carregarEquipeDaEscola(id);
    }
  },
  // "Fazer chamada" a partir de uma aula da agenda (mesmo caminho da aba Turmas)
  abrirChamada: async (turmaId) => {
    state.professorTurmaId = turmaId;
    state.professorTab = "aulas";
    state.professorNotasSalvas = false;
    state.professorNotasErro = "";
    state.professorAtividadeEditandoId = null;
    state.professorAtividadeNome = "";
    state.professorAtividadeExcluirConfirmId = null;
    state.cal.diaAberto = null;
    const turma = professorTurmaAtual();
    render();
    if(turma) await Promise.all([carregarRegistroDoDia(turma), carregarAtividadesDaTurma(turma)]);
  },
});

/* Aba "Início" (secretaria e professor): chamadas de hoje, próxima aula e atalhos
   para o que a pessoa mais usa. Tela e histórico de uso ficam em inicio.js. */
const inicio = criarInicio({
  state, ICONS, escapeHtml, horarios, render,
  hojeISO: dataDeHojeISO,
  dataExtenso: dataDeHojeExtenso,
  statusChamada: statusChamadaDaAula,
  pill: pillStatusChamada,
  hhmmParaMin,
  moduloBloqueado: (key) => dev.moduloBloqueado(state.screen, key),
  carregarChamadasProf: () => carregarChamadasDeHojeProfessor(),
  carregarRelatorioDia: (escolaId, data) => carregarRelatorioDoDia(escolaId, data),
  abrirChamada: (turmaId) => professorAbrirChamada(turmaId),
  abrirChamadaHistorica: (turmaId, data) => professorAbrirChamadaHistorica(turmaId, data),
  formatarData: (data) => formatarDataBr(data),
});

/* "Fazer chamada" a partir da aba Início (mesmo caminho do atalho da agenda). */
async function professorAbrirChamada(turmaId){
  state.professorTurmaId = turmaId;
  state.professorTab = "aulas";
  state.professorNotasSalvas = false;
  state.professorNotasErro = "";
  state.professorAtividadeEditandoId = null;
  state.professorAtividadeNome = "";
  state.professorAtividadeExcluirConfirmId = null;
  state.cal.diaAberto = null;
  const turma = professorTurmaAtual();
  render();
  if(turma) await Promise.all([carregarRegistroDoDia(turma), carregarAtividadesDaTurma(turma)]);
}

async function professorAbrirChamadaHistorica(turmaId, data){
  if(data && !dentroDoPrazoProfessor(data, dataDeHojeISO())){
    alert(`O prazo do professor é de ${CHAMADA_PRAZO_DIAS} dias para registrar ou editar. Para uma chamada mais antiga, use "Solicitar ajuste" em Relatórios (a secretaria faz).`);
    return;
  }
  state.professorChamadaData=data;
  await professorAbrirChamada(turmaId);
}

/* Relógio da aba Início: anda as contagens a cada 30 s e relê as chamadas de tempos em tempos. */
setInterval(() => { if(document.visibilityState === "visible") inicio.tique(); }, inicio.TIQUE_MS);
document.addEventListener("visibilitychange", () => { if(document.visibilityState === "visible") inicio.aoVoltarParaAba(); });

/* Aba "Cursos e turmas" (secretaria): personaliza cursos, modalidades, salas
   e turmas da unidade. Tela e gravação ficam em cursos.js. */
const cursosCfg = criarCursos({
  state, render, ICONS, escapeHtml, db, doc, updateDoc, deleteField,
  padraoDoCatalogo,
  garantirTurmas: () => garantirTurmasDaUnidade(),
  abrirHorarios: () => { state.instTab = "horarios"; render(); horarios.aoAbrir(); },
});

const alunos = criarAlunos({ state, render, ICONS, escapeHtml });
const familia = criarFamilia({ state, render, ICONS, escapeHtml });
const financeiro = criarFinanceiro({ state, render, ICONS, escapeHtml });
const conteudos = criarConteudos({ state, render, ICONS, escapeHtml });
const relatorios = criarRelatorios({ state, render, ICONS, escapeHtml });

/* ================================================================== */
/* Carregamento de dados no Firestore, por perfil                      */
/* ================================================================== */
async function carregarDadosDoPerfil(){
  const perfil = state.perfil;

  if(perfil.role === "aluno"){
    if(!perfil.alunoId) throw new Error("Seu perfil de aluno não está vinculado a um cadastro. Fale com a secretaria.");
    const snap = await getDoc(doc(db, "alunos", perfil.alunoId));
    if(!snap.exists()) throw new Error("Cadastro do aluno não encontrado. Fale com a secretaria.");
    state.data.aluno = normalizeAluno(snap.id, snap.data());
    state.alunoTab = "calendario";
    state.screen = "aluno";
    carregarCalendarioDoAluno(state.data.aluno);
    solicitacoes.carregarParaFamilia(solicitacaoEscolasDaFamilia());
    return;
  }

  if(perfil.role === "responsavel"){
    const ids = Array.isArray(perfil.alunosIds) ? perfil.alunosIds : [];
    if(ids.length === 0) throw new Error("Nenhum aluno vinculado ao seu cadastro de responsável. Fale com a secretaria.");
    const snaps = await Promise.all(ids.map(id => getDoc(doc(db, "alunos", id))));
    const alunos = snaps.filter(s => s.exists()).map(s => normalizeAluno(s.id, s.data()));
    if(alunos.length === 0) throw new Error("Não encontramos os cadastros dos seus filhos. Fale com a secretaria.");
    state.data.familiaAlunos = alunos;
    state.familiaStudentId = alunos[0].id;
    state.familiaTab = "calendario";
    state.screen = "familia";
    carregarCalendarioDoAluno(alunos[0]);
    alunos.forEach(a => carregarContratosDoAluno(a.id));   // alimenta o aviso de contrato pendente
    solicitacoes.carregarParaFamilia(solicitacaoEscolasDaFamilia());
    return;
  }

  if(perfil.role === "professor"){
    state.data.professorNome = perfil.nome || "Professor(a)";
    state.data.professorDisciplinas = Array.isArray(perfil.disciplinas)
      ? perfil.disciplinas
      : (perfil.disciplina ? [perfil.disciplina] : []);
    const q = query(collection(db, "turmas"), where("professorId", "==", state.authUser.uid));
    const snaps = await getDocs(q);
    const turmasDoProf = snaps.docs.map(d => ({ id: d.id, ...d.data(), alunos: d.data().alunos || [] })).filter(t => !t.arquivada);
    // desativadas e VIP canceladas não entram nas aulas futuras do professor
    state.data.professorTurmas = turmasDoProf.filter(t => t.ativa !== false && !t.desativada);
    // desativadas (não VIP): aparecem só em Turmas > "Turmas desativadas", onde dá para reativar
    state.data.professorTurmasInativas = turmasDoProf.filter(t => t.ativa === false && !t.desativada);
    state.professorTab = "inicio";   // a primeira tela é o Início (chamadas de hoje, próxima aula, atalhos)
    state.professorTurmaId = null;
    state.screen = "professor";
    carregarConteudosDoProfessor(state.authUser.uid);
    carregarEventosDoProfessor();
    inicio.aoAbrir();
    carregarRelatoriosProfessor();
    return;
  }

  if(perfil.role === "instituicao"){
    const ids = Array.isArray(perfil.escolasIds) && perfil.escolasIds.length
      ? perfil.escolasIds
      : (perfil.escolaId ? [perfil.escolaId] : []);
    if(ids.length === 0) throw new Error("Nenhuma escola vinculada ao seu perfil. Fale com a secretaria.");
    const snaps = await Promise.all(ids.map(id => getDoc(doc(db, "escolas", id))));
    const escolas = {};
    snaps.forEach(s => { if(s.exists()) escolas[s.id] = normalizeEscola(s.data()); });
    if(Object.keys(escolas).length === 0) throw new Error("Não encontramos os dados da(s) escola(s) vinculada(s).");
    state.data.escolas = escolas;
    if(Object.keys(escolas).length === 1){
      state.escolaSelecionadaId = Object.keys(escolas)[0];
      state.instTab = "inicio";   // a primeira tela é o Início (chamadas de hoje, próxima aula, atalhos)
      state.screen = "instituicao";
      carregarTurmasDaInstituicao(state.escolaSelecionadaId);
      inicio.aoAbrir();
    } else {
      state.screen = "escola-picker";
    }
    return;
  }

  throw new Error("Seu usuário não tem um tipo de acesso configurado. Fale com a secretaria.");
}

/* Matrículas do aluno: uma por curso, com a vigência do contrato e o histórico
   de renovações. Guardadas no próprio documento do aluno (campo `matriculas`). */
function normalizarMatriculas(lista){
  if(!Array.isArray(lista)) return [];
  return lista.filter(m => m && typeof m === "object").map(m => ({
    id: m.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 8)),
    curso: String(m.curso || ""),
    inicio: String(m.inicio || ""),       // "AAAA-MM-DD"
    termino: String(m.termino || ""),     // "AAAA-MM-DD"
    meses: Number(m.meses) || 0,
    criadoEm: String(m.criadoEm || ""),
    renovacoes: Array.isArray(m.renovacoes) ? m.renovacoes.map(r => ({
      em: String(r?.em || ""), meses: Number(r?.meses) || 0,
      de: String(r?.de || ""), ate: String(r?.ate || ""), obs: String(r?.obs || ""),
      valorCurso: Number(r?.valorCurso) || 0, numParcelas: Number(r?.numParcelas) || 0,
      valorParcela: Number(r?.valorParcela) || 0, reajustePct: Number(r?.reajustePct) || 0,
      contratoId: String(r?.contratoId || ""),
      geradoId: String(r?.geradoId || ""),   // backup do contrato gerado (contratosGerados/{id})
      competencias: Array.isArray(r?.competencias) ? r.competencias.map(String) : [],   // mensalidades lançadas na renovação
    })) : [],
  }));
}

function normalizeAluno(id, dados){
  return {
    id,
    matriculas: normalizarMatriculas(dados.matriculas),
    nome: dados.nome || "",
    turma: dados.turma || "",
    contato: dados.contato || "",
    nascimento: dados.nascimento || "",   // "AAAA-MM-DD" — alimenta a aba "Aniversários"
    email: dados.email || "",      // e-mail de acesso (login), quando o aluno tem
    uid: dados.uid || null,        // uid no Firebase Auth, quando o aluno tem login
    escolaId: dados.escolaId || "",
    idAluno: dados.idAluno || "",   // código sequencial (ver proximoIdAluno) — pode não existir em cadastros antigos ainda não migrados
    sexo: dados.sexo || "",         // "masculino" | "feminino" | "" — define qual foto padrão aparece
    situacao: ["ativo", "inativo", "cancelado"].includes(dados.situacao) ? dados.situacao : "ativo",
    situacaoEm: dados.situacaoEm || "",        // "AAAA-MM-DD" em que virou inativo/cancelado
    motivoSaida: dados.motivoSaida || "",
    matriculadoEm: dados.matriculadoEm || "",  // "AAAA-MM-DD" da matrícula (vazio em cadastros antigos)
    acessoEnviadoEm: dados.acessoEnviadoEm || "",        // "AAAA-MM-DD" do último envio de login/senha (aba Senhas & acessos)
    contratoStatus: dados.contratoStatus || "",          // "assinado" | "pendente" | "" (sem contrato registrado)
    contratoEnviadoEm: dados.contratoEnviadoEm || "",    // "AAAA-MM-DD" do último envio pra assinatura
    contratosSalvos: Number(dados.contratosSalvos) || 0, // quantos PDFs de contrato estão guardados (coleção `contratos`)
    foto: dados.foto || (dados.nome || "?").split(" ").map(p=>p[0]).slice(0,2).join("").toUpperCase(),
    notas: Array.isArray(dados.notas) ? dados.notas : [],
    presenca: {
      percentual: dados.presenca?.percentual ?? 0,
      faltasMes: dados.presenca?.faltasMes ?? 0,
      registros: Array.isArray(dados.presenca?.registros) ? dados.presenca.registros : [],
    },
    financeiro: {
      mensalidades: Array.isArray(dados.financeiro?.mensalidades)
        ? dados.financeiro.mensalidades.map(normalizeMensalidade)
        : [],
    },
    comunicados: Array.isArray(dados.comunicados) ? dados.comunicados : [],
    ficha: dados.ficha && typeof dados.ficha === "object" ? dados.ficha : null,   // ficha de saúde/emergência (ver alunoFichaInfo)
  };
}

function normalizeEscola(dados){
  const ufOriginal = String(dados.uf || "").trim().toUpperCase();
  // Corrige o valor invertido que foi salvo para as unidades do Paraná.
  const uf = ufOriginal === "RP" ? "PR" : ufOriginal;
  return {
    nome: dados.nome || "",
    uf,
    data: dados.data || "",
    turmas: Array.isArray(dados.turmas) ? dados.turmas : [],
    faltantes: Array.isArray(dados.faltantes) ? dados.faltantes : [],
    alunos: Array.isArray(dados.alunos) ? dados.alunos : [],
    catalogo: normalizarCatalogo(dados.catalogo),   // cursos, modalidades e salas personalizados (aba "Cursos e turmas"); null = lista padrão
  };
}

/* ==================================================================
   Financeiro — mensalidades lançadas à mão pela secretaria na ficha
   de cada aluno (sem ligação com contrato, sem boleto/gateway). Tudo
   que a tela mostra (status, próxima cobrança, histórico, o painel da
   instituição) é calculado em cima dessa lista — nunca fica um número
   "pronto" guardado no banco, pra nunca ficar desatualizado.
   ================================================================== */
function normalizeMensalidade(m){
  return {
    id: m.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 8)),
    competencia: m.competencia || "",      // "AAAA-MM"
    valor: Number(m.valor) || 0,
    vencimento: m.vencimento || "",        // "AAAA-MM-DD"
    status: m.status === "pago" ? "pago" : "pendente",
    formaPagamento: m.formaPagamento || "",
    dataPagamento: m.dataPagamento || "",
    // Anexos opcionais lançados à mão pela secretaria (sem gateway/banco
    // de verdade — ver comentário no topo do arquivo): o PDF do boleto
    // fica embutido em base64 no próprio documento (o app não usa
    // Storage), por isso o limite de tamanho em BOLETO_PDF_TAMANHO_MAX.
    pixCopiaCola: m.pixCopiaCola || "",
    pixTipo: m.pixTipo || "",                 // "copiaCola" | "chaveEscola" — só quando há Pix envolvido
    codigoBarras: m.codigoBarras || "",
    boletoPdfNome: m.boletoPdfNome || "",
    boletoPdfDados: m.boletoPdfDados || "",   // data URL "data:application/pdf;base64,...."
    boletoArquivoId: m.boletoArquivoId || "",         // carnê: PDF guardado à parte (boletosArquivos/{id}_{n})
    boletoArquivoPartes: Number(m.boletoArquivoPartes) || 0,
    linkPagamento: m.linkPagamento || "",     // link de pagamento (cartão)
    criadoEm: m.criadoEm || "",               // "AAAA-MM-DD" do dia em que a cobrança foi lançada
                                               // (alimenta "Cobranças dos últimos 30 dias" na aba Financeiro)
  };
}

// Firestore recusa gravar documento com mais de 1 MiB; um PDF em base64
// cresce uns 33% sobre o tamanho original, então trava bem antes disso
// pra sempre sobrar espaço pro resto do documento do aluno.
const BOLETO_PDF_TAMANHO_MAX = 600 * 1024; // 600KB

/* Lê um arquivo escolhido pelo <input type="file"> e devolve como Data
   URL (base64), pronto pra guardar direto no campo boletoPdfDados. */
function lerArquivoComoDataUrl(file){
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("Falha ao ler o arquivo."));
    reader.readAsDataURL(file);
  });
}

/* ------------------------------------------------------------------
   Leitura automática do PDF do boleto.
   Ao anexar o PDF, o app lê o arquivo no próprio navegador (nada vai pra
   servidor) e tenta achar:
     • a linha digitável / código de barras (47 dígitos de boleto bancário
       ou 48 de convênio/arrecadação) — com conferência dos dígitos
       verificadores, pra saber se a leitura veio certa;
     • o Pix copia e cola (texto que começa com 000201 e termina com o CRC
       "6304XXXX"), conferindo o CRC; se o PDF só tiver o QR Code do Pix
       (sem o texto), o QR é decodificado com o jsQR;
     • o valor e o vencimento, que vêm embutidos na linha digitável de 47
       dígitos (só preenche se os campos estiverem vazios).
   PDF escaneado (só imagem) cai no OCR, que erra mais — nesse caso a tela
   avisa pra conferir. Nada é gravado até a secretaria clicar em "Lançar".
   ------------------------------------------------------------------ */
function dvMod10(num){
  let soma = 0, mult = 2;
  for(let i = num.length - 1; i >= 0; i--){
    const p = Number(num[i]) * mult;
    soma += p > 9 ? Math.floor(p / 10) + (p % 10) : p;
    mult = mult === 2 ? 1 : 2;
  }
  return (10 - (soma % 10)) % 10;
}

function linhaDigitavel47Valida(d){
  if(d.length !== 47) return false;
  return [[0, 9, 9], [10, 20, 20], [21, 31, 31]].every(([ini, fim, dv]) => dvMod10(d.slice(ini, fim)) === Number(d[dv]));
}

function linhaDigitavel48Valida(d){
  if(d.length !== 48) return false;
  // blocos de 11 dígitos + DV. Mod 10 vale pra identificadores 6 e 7; os
  // demais usam mod 11, que não conferimos aqui (aceitamos como "ok").
  if(!["6", "7"].includes(d[2])) return true;
  return [0, 12, 24, 36].every(i => dvMod10(d.slice(i, i + 11)) === Number(d[i + 11]));
}

function acharLinhaDigitavel(texto){
  const t = String(texto || "");
  const candidatos = [];
  const re47 = /(\d{5})[.\s]?(\d{5})\s+(\d{5})[.\s]?(\d{6})\s+(\d{5})[.\s]?(\d{6})\s+(\d)\s+(\d{14})/g;
  const re48 = /(\d{11})[-\s]?(\d)\s+(\d{11})[-\s]?(\d)\s+(\d{11})[-\s]?(\d)\s+(\d{11})[-\s]?(\d)/g;
  const reSolta = /\d[\d.\s-]{44,62}\d/g;
  let m;
  while((m = re47.exec(t))) candidatos.push(m[0].replace(/\D/g, ""));
  while((m = re48.exec(t))) candidatos.push(m[0].replace(/\D/g, ""));
  while((m = reSolta.exec(t))) candidatos.push(m[0].replace(/\D/g, ""));
  const validos = candidatos.filter(d => (d.length === 47 && linhaDigitavel47Valida(d)) || (d.length === 48 && linhaDigitavel48Valida(d)));
  if(validos.length) return { digitos: validos[0], valida: true };
  const qualquer = candidatos.find(d => d.length === 47 || d.length === 48);
  return qualquer ? { digitos: qualquer, valida: false } : { digitos: "", valida: false };
}

/* O vencimento do boleto vem como "fator" (dias desde 07/10/1997). Em
   fev/2025 o fator voltou pra 1000, então um mesmo número pode ser de dois
   ciclos: escolhemos a data mais próxima de hoje. */
function vencimentoDoFator(fator){
  const n = Number(fator);
  if(!n) return "";
  const DIA = 86400000;
  const c1 = Date.UTC(1997, 9, 7) + n * DIA;
  const c2 = c1 + 9000 * DIA;
  const agora = Date.now();
  const alvo = Math.abs(c1 - agora) <= Math.abs(c2 - agora) ? c1 : c2;
  return new Date(alvo).toISOString().slice(0, 10);
}

function crc16Pix(str){
  let crc = 0xFFFF;
  for(let i = 0; i < str.length; i++){
    crc ^= str.charCodeAt(i) << 8;
    for(let b = 0; b < 8; b++){
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xFFFF;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/* O Pix pode ter espaços de verdade (nome do recebedor, cidade), e quando o
   código quebra de linha no PDF não há espaço nenhum na quebra. Por isso
   tentamos primeiro só sem as quebras de linha e, se o CRC não fechar,
   sem nenhum espaço. O CRC garante que só devolvemos um código íntegro. */
function acharPixNoTexto(texto){
  const variantes = [
    String(texto || "").replace(/[\r\n]+/g, ""),
    String(texto || "").replace(/\s+/g, ""),
  ];
  for(const t of variantes){
    let i = t.indexOf("000201");
    while(i !== -1){
      let j = t.indexOf("6304", i + 6);
      while(j !== -1 && (j - i) <= 700){
        const cand = t.slice(i, j + 8);
        if(cand.length === (j - i) + 8 && crc16Pix(cand.slice(0, -4)) === cand.slice(-4).toUpperCase()) return cand;
        j = t.indexOf("6304", j + 1);
      }
      i = t.indexOf("000201", i + 1);
    }
  }
  return "";
}

async function lerQrPixDoPdf(file){
  if(!window.pdfjsLib || !(await garantirJsQR())) return "";
  const buffer = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;
  const paginas = Math.min(pdf.numPages, 2);
  for(let p = 1; p <= paginas; p++){
    const page = await pdf.getPage(p);
    for(const escala of [2, 3]){
      const viewport = page.getViewport({ scale: escala });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const r = window.jsQR(img.data, canvas.width, canvas.height);
      canvas.width = canvas.height = 0;
      if(r && r.data){
        const pix = acharPixNoTexto(r.data);
        if(pix) return pix;
      }
    }
  }
  return "";
}

/* Devolve { codigoBarras, pix, valor, vencimento, avisos[] }. Nunca lança
   erro por causa da leitura em si: se não achou nada, volta tudo vazio. */
async function lerDadosDoBoletoPdf(file){
  const avisos = [];
  let texto = "";
  try { texto = await extrairTextoDoPdf(file); } catch(e){ texto = ""; }

  const varios = acharTodasLinhasDigitaveis(texto);
  if(varios.length > 1){
    return { codigoBarras: "", pix: "", valor: 0, vencimento: "", avisos: [
      `Esse PDF tem ${varios.length} boletos (parece um carnê). Para não misturar os códigos, nada foi preenchido. Use a aba "Carnê" em Financeiro.`,
    ] };
  }

  let linha = acharLinhaDigitavel(texto);
  let pix = acharPixNoTexto(texto);

  const semTexto = texto.replace(/\s+/g, "").length < 80;
  if(semTexto && !linha.digitos){
    try {
      const r = await extrairTextoContrato(file);
      texto = r.texto;
      linha = acharLinhaDigitavel(texto);
      if(!pix) pix = acharPixNoTexto(texto);
      avisos.push("PDF escaneado, lido por OCR — confira os números com o boleto.");
    } catch(e){ /* OCR indisponível: segue sem */ }
  }
  if(!pix){
    try { pix = await lerQrPixDoPdf(file); } catch(e){ pix = ""; }
  }

  if(linha.digitos && !linha.valida){
    avisos.push("A linha digitável lida não passou na conferência dos dígitos — confira com o boleto.");
  }

  let valor = 0, vencimento = "";
  if(linha.digitos.length === 47){
    valor = Number(linha.digitos.slice(37, 47)) / 100;
    vencimento = vencimentoDoFator(linha.digitos.slice(33, 37));
  }
  return { codigoBarras: linha.digitos, pix, valor, vencimento, avisos };
}

/* Joga o que foi lido nos campos do formulário (da aba Financeiro ou da
   ficha do aluno). Valor e vencimento só entram se estiverem vazios. */
function aplicarDadosDoBoleto(prefixo, lido){
  const k = prefixo === "aluno-fin"
    ? { cod: "alunoFinCodigoBarras", pix: "alunoFinPix", comPix: "alunoFinBoletoComPix", valor: "alunoFinValor", venc: "alunoFinVencimento", msg: "alunoFinMensagem" }
    : { cod: "finCobrancaCodigoBarras", pix: "finCobrancaPix", comPix: "finCobrancaBoletoComPix", valor: "finCobrancaValor", venc: "finCobrancaVencimento", msg: "finCobrancaMensagem" };
  if(!lido){
    state[k.msg] = "PDF anexado, mas não consegui ler os códigos — digite o código de barras e o Pix à mão.";
    return;
  }
  const achou = [];
  if(lido.codigoBarras){ state[k.cod] = lido.codigoBarras; achou.push("código de barras"); }
  if(lido.pix){ state[k.pix] = lido.pix; state[k.comPix] = true; achou.push("Pix copia e cola"); }
  if(lido.valor > 0 && !String(state[k.valor] || "").trim()){ state[k.valor] = lido.valor.toFixed(2); achou.push("valor"); }
  if(lido.vencimento && !String(state[k.venc] || "").trim()){ state[k.venc] = lido.vencimento; achou.push("vencimento"); }
  if(achou.length){
    state[k.msg] = `Lido do PDF: ${achou.join(", ")}.${lido.avisos.length ? " " + lido.avisos.join(" ") : ""}`;
  } else {
    state[k.msg] = `PDF anexado, mas não achei código de barras nem Pix nele — digite à mão.${lido.avisos.length ? " " + lido.avisos.join(" ") : ""}`;
  }
}

/* ------------------------------------------------------------------
   Carnê de boletos: um PDF com vários boletos (um por parcela).
   O carnê não cabe dentro do documento do aluno (limite de 1 MiB do
   Firestore), então o PDF é guardado UMA vez, cortado em pedaços, em
   `boletosArquivos/{arquivoId}_{n}` (mesmo esquema dos contratos), e
   cada cobrança só guarda a referência (boletoArquivoId/Partes) mais o
   que foi lido do boleto dela: linha digitável, valor, vencimento e o
   Pix copia e cola (lido do QR Code impresso no boleto).
     boletosArquivos/{arquivoId}_{n}
       arquivoId, alunoId, escolaId, ordem, nome, parte (texto base64)
   ------------------------------------------------------------------ */
const BOLETO_ARQ_TAMANHO_MAX = 4 * 1024 * 1024;   // 4 MB por PDF de carnê
const BOLETO_ARQ_PARTE_TAMANHO = 700000;          // caracteres base64 por documento
const CARNE_PAGINAS_MAX = 30;                     // páginas lidas procurando QR Code

/* Todas as linhas digitáveis de 47 dígitos (boleto bancário) que passam na
   conferência dos dígitos verificadores, na ordem em que aparecem. */
function acharTodasLinhasDigitaveis(texto){
  const t = String(texto || "");
  const re47 = /(\d{5})[.\s]?(\d{5})\s+(\d{5})[.\s]?(\d{6})\s+(\d{5})[.\s]?(\d{6})\s+(\d)\s+(\d{14})/g;
  const lista = [];
  let m;
  while((m = re47.exec(t))){
    const d = m[0].replace(/\D/g, "");
    if(linhaDigitavel47Valida(d) && !lista.includes(d)) lista.push(d);
  }
  return lista;
}

/* Procura TODOS os QR Codes de Pix do PDF. Ler a página inteira de uma vez
   falha quando há vários QR (e o código de barras) na mesma folha; por isso
   a página é desenhada e lida em blocos de 600px com sobreposição. Só vale
   QR cujo conteúdo seja um Pix com CRC conferindo. Devolve os Pix na ordem
   do documento (página, de cima pra baixo). */
/* ------------------------------------------------------------------
   Carregamento das bibliotecas de QR Code. O endereço do cdnjs pode não
   responder (bloqueio, rede da escola, caminho que mudou), e sem a jsQR o
   carnê ficava sem Pix. Por isso o app tenta, em ordem: o arquivo que fica
   na mesma pasta do index.html (jsQR.min.js / qrcode.min.js) e depois
   outros endereços públicos. A primeira que funcionar vale.
   ------------------------------------------------------------------ */
const JSQR_URLS = [
  "jsQR.min.js",
  "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js",
  "https://unpkg.com/jsqr@1.4.0/dist/jsQR.js",
  "https://cdnjs.cloudflare.com/ajax/libs/jsQR/1.4.0/jsQR.min.js",
];
const QRCODE_URLS = [
  "qrcode.min.js",
  "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js",
  "https://unpkg.com/qrcode-generator@1.4.4/qrcode.js",
  "https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js",
];

function carregarScriptExterno(urls, jaCarregou){
  return new Promise(resolve => {
    let i = 0;
    const tentar = () => {
      if(jaCarregou()) return resolve(true);
      if(i >= urls.length) return resolve(false);
      const s = document.createElement("script");
      s.src = urls[i++];
      s.onload = () => (jaCarregou() ? resolve(true) : tentar());
      s.onerror = () => { s.remove(); tentar(); };
      document.head.appendChild(s);
    };
    tentar();
  });
}

let _jsqrPromessa = null;
function garantirJsQR(){
  if(typeof window.jsQR === "function") return Promise.resolve(true);
  if(!_jsqrPromessa){
    _jsqrPromessa = carregarScriptExterno(JSQR_URLS, () => typeof window.jsQR === "function")
      .then(ok => { if(!ok) _jsqrPromessa = null; return ok; });   // se falhou, deixa tentar de novo depois
  }
  return _jsqrPromessa;
}

let _qrcodeTentado = false;
function pedirQrcodeBiblioteca(){
  if(_qrcodeTentado) return;
  _qrcodeTentado = true;
  carregarScriptExterno(QRCODE_URLS, () => typeof window.qrcode === "function").then(ok => {
    if(ok){ _qrSvgCache.clear(); render(); }
    else console.warn("Não consegui carregar a biblioteca que desenha o QR Code do Pix.");
  });
}

/* Converte a imagem que o pdf.js entrega (data RGB/RGBA/cinza/1bpp, ou bitmap)
   em RGBA sobre fundo branco, pronta pro jsQR. */
function imagemPdfParaRgba(img){
  if(!img || !img.width || !img.height) return null;
  const w = img.width, h = img.height, n = w * h;
  if(img.bitmap){
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.fillStyle = "#fff";
    x.fillRect(0, 0, w, h);
    x.drawImage(img.bitmap, 0, 0, w, h);
    return { data: x.getImageData(0, 0, w, h).data, width: w, height: h };
  }
  const d = img.data;
  if(!d) return null;
  const out = new Uint8ClampedArray(n * 4);
  if(d.length === n * 4){
    for(let i = 0; i < n; i++){
      const a = d[i * 4 + 3] / 255;
      out[i * 4] = d[i * 4] * a + 255 * (1 - a);
      out[i * 4 + 1] = d[i * 4 + 1] * a + 255 * (1 - a);
      out[i * 4 + 2] = d[i * 4 + 2] * a + 255 * (1 - a);
      out[i * 4 + 3] = 255;
    }
  } else if(d.length === n * 3){
    for(let i = 0; i < n; i++){
      out[i * 4] = d[i * 3]; out[i * 4 + 1] = d[i * 3 + 1]; out[i * 4 + 2] = d[i * 3 + 2]; out[i * 4 + 3] = 255;
    }
  } else if(d.length === n){
    for(let i = 0; i < n; i++){ out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = d[i]; out[i * 4 + 3] = 255; }
  } else if(d.length === ((w + 7) >> 3) * h){
    const linha = (w + 7) >> 3;
    for(let y = 0; y < h; y++){
      for(let x = 0; x < w; x++){
        const v = (d[y * linha + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
        const k = (y * w + x) * 4;
        out[k] = out[k + 1] = out[k + 2] = v; out[k + 3] = 255;
      }
    }
  } else {
    return null;
  }
  return { data: out, width: w, height: h };
}

/* Lê o QR de uma imagem já em RGBA; se falhar, tenta de novo com borda branca
   em volta (alguns QR vêm cortados rente, sem a margem que o leitor precisa). */
function lerQrDeImagemRgba(rgba){
  let r = window.jsQR(rgba.data, rgba.width, rgba.height, { inversionAttempts: "attemptBoth" });
  if(r && r.data) return r.data;
  const borda = Math.round(Math.max(rgba.width, rgba.height) * 0.15);
  const W = rgba.width + borda * 2, H = rgba.height + borda * 2;
  const origem = document.createElement("canvas");
  origem.width = rgba.width; origem.height = rgba.height;
  origem.getContext("2d").putImageData(new ImageData(rgba.data, rgba.width, rgba.height), 0, 0);
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.fillStyle = "#fff";
  x.fillRect(0, 0, W, H);
  x.drawImage(origem, borda, borda);
  const g = x.getImageData(0, 0, W, H);
  r = window.jsQR(g.data, W, H, { inversionAttempts: "attemptBoth" });
  return r && r.data ? r.data : "";
}

/* 1º método: lê as IMAGENS que estão dentro da página (o QR do boleto é uma
   imagem), sem desenhar a página. Não depende de resolução nem de como o
   navegador desenha. Acompanha a matriz de posição pra saber a ordem (de
   cima pra baixo) de cada imagem. Devolve [{ pix, y, x }] (pontos, de cima). */
async function qrsDasImagensDaPagina(page, diag){
  const OPS = window.pdfjsLib.OPS;
  if(!OPS || !page.getOperatorList) return [];
  const ol = await page.getOperatorList();
  const altura = page.view ? (page.view[3] - page.view[1]) : 0;
  const mul = (m, n) => [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
  ];
  let ctm = [1, 0, 0, 1, 0, 0];
  const pilha = [];
  const achados = [];
  let tentadas = 0;
  for(let i = 0; i < ol.fnArray.length && tentadas < 80; i++){
    const fn = ol.fnArray[i], args = ol.argsArray[i];
    if(fn === OPS.save){ pilha.push(ctm.slice()); continue; }
    if(fn === OPS.restore){ ctm = pilha.pop() || [1, 0, 0, 1, 0, 0]; continue; }
    if(fn === OPS.transform){ ctm = mul(args, ctm); continue; }
    if(fn !== OPS.paintImageXObject && fn !== OPS.paintInlineImageXObject) continue;

    let img = null;
    if(fn === OPS.paintInlineImageXObject){
      img = args[0];
    } else {
      const id = args[0];
      const pool = typeof id === "string" && id.startsWith("g_") ? page.commonObjs : page.objs;
      img = await Promise.race([
        new Promise(res => { try { pool.get(id, res); } catch(e){ res(null); } }),
        new Promise(res => setTimeout(() => res(null), 3000)),
      ]);
    }
    if(!img || !img.width || img.width < 60 || img.height < 60) continue;
    if(Math.abs(img.width - img.height) > 0.2 * Math.max(img.width, img.height)) continue;   // QR é quadrado
    tentadas++;
    if(diag) diag.imagens++;
    const rgba = imagemPdfParaRgba(img);
    if(!rgba) continue;
    const pix = acharPixNoTexto(lerQrDeImagemRgba(rgba));
    if(!pix) continue;
    const topo = Math.max(ctm[5], ctm[3] + ctm[5]);
    achados.push({ pix, y: altura - topo, x: Math.min(ctm[4], ctm[0] + ctm[4]) });
  }
  return achados;
}

async function lerQrsPixDoPdf(file, aoProgresso, esperados = 0){
  const resultado = { pixes: [], motivo: "", diag: { imagens: 0, nasImagens: 0, naPagina: 0 } };
  if(!(await garantirJsQR())){ resultado.motivo = "jsqr-ausente"; return resultado; }
  if(!window.pdfjsLib){ resultado.motivo = "pdfjs-ausente"; return resultado; }
  const buffer = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;
  const paginas = Math.min(pdf.numPages, CARNE_PAGINAS_MAX);
  const achados = new Map();   // pix -> { pagina, y, x } (y e x em pontos do PDF, de cima pra baixo)

  // Método 1: imagens embutidas na página.
  for(let p = 1; p <= paginas; p++){
    if(aoProgresso) aoProgresso(p, paginas, 0);
    await new Promise(r => setTimeout(r, 0));
    try {
      const page = await pdf.getPage(p);
      const itens = await qrsDasImagensDaPagina(page, resultado.diag);
      itens.forEach(q => { if(!achados.has(q.pix)) achados.set(q.pix, { pagina: p, y: q.y, x: q.x }); });
    } catch(e){
      console.warn(`Carnê: não consegui ler as imagens da página ${p}:`, e);
    }
  }
  resultado.diag.nasImagens = achados.size;

  // Método 2 (se faltar QR): desenha a página e procura o QR em blocos, em
  // resoluções diferentes. Mais lento, por isso só entra quando precisa.
  const passadas = [
    { escala: 3, inversao: "dontInvert" },
    { escala: 4, inversao: "attemptBoth" },
    { escala: 2, inversao: "attemptBoth" },
  ];
  for(let k = 0; k < passadas.length; k++){
    if(!esperados || achados.size >= esperados) break;
    const { escala, inversao } = passadas[k];
    const TAM = 200 * escala, PASSO = 100 * escala;   // janela de 200pt, andando de 100 em 100pt
    for(let p = 1; p <= paginas; p++){
      if(aoProgresso) aoProgresso(p, paginas, k + 1);
      await new Promise(r => setTimeout(r, 0));
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({ scale: escala });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      for(let y = 0; y < canvas.height; y += PASSO){
        for(let x = 0; x < canvas.width; x += PASSO){
          const w = Math.min(TAM, canvas.width - x), h = Math.min(TAM, canvas.height - y);
          if(w < TAM / 4 || h < TAM / 4) continue;
          const img = ctx.getImageData(x, y, w, h);
          const r = window.jsQR(img.data, w, h, { inversionAttempts: inversao });
          if(!r || !r.data) continue;
          const pix = acharPixNoTexto(r.data);
          if(!pix || achados.has(pix)) continue;
          achados.set(pix, {
            pagina: p,
            y: (y + r.location.topLeftCorner.y) / escala,
            x: (x + r.location.topLeftCorner.x) / escala,
          });
        }
      }
      canvas.width = canvas.height = 0;
    }
  }
  resultado.diag.naPagina = achados.size - resultado.diag.nasImagens;

  resultado.pixes = [...achados.entries()]
    .sort((a, b) => a[1].pagina - b[1].pagina || a[1].y - b[1].y || a[1].x - b[1].x)
    .map(([pix]) => pix);
  if(!resultado.pixes.length) resultado.motivo = "nenhum";
  return resultado;
}

/* Lê o carnê inteiro. Devolve { boletos: [{ codigoBarras, valor, vencimento,
   pix }], avisos[] }, em ordem de vencimento. O Pix só é ligado a cada
   boleto quando a quantidade de QR Codes bate com a de boletos (a ordem no
   PDF é a mesma); se não bater, fica sem Pix em vez de arriscar trocar. */
async function lerCarnePdf(file, aoProgresso){
  const avisos = [];
  let texto = "";
  try { texto = await extrairTextoDoPdf(file); } catch(e){ texto = ""; }
  const linhas = acharTodasLinhasDigitaveis(texto);
  if(!linhas.length){
    return { boletos: [], avisos: ["Não achei nenhum boleto (linha digitável) nesse PDF. Carnê escaneado (foto) não dá para ler automaticamente."] };
  }

  let pixes = [];
  let motivo = "";
  let diag = null;
  try {
    const lido = await lerQrsPixDoPdf(file, aoProgresso, linhas.length);
    pixes = lido.pixes;
    motivo = lido.motivo;
    diag = lido.diag;
  } catch(e){
    console.warn("Falha ao ler QR do carnê:", e);
    motivo = "erro";
  }
  const detalhe = diag ? ` (diagnóstico: ${diag.imagens} imagem(ns) quadrada(s) no PDF, QR lido em ${diag.nasImagens} delas e em mais ${diag.naPagina} pelas páginas)` : "";
  console.info(`Carnê: ${linhas.length} boleto(s), ${pixes.length} QR Code(s) de Pix${motivo ? ` [motivo: ${motivo}]` : ""}${detalhe}.`);
  const pareia = pixes.length === linhas.length;
  if(!pixes.length){
    const porque = motivo === "jsqr-ausente"
      ? "A biblioteca que lê QR Code (jsQR) não carregou, nem pelo arquivo local nem pela internet. Coloque o arquivo jsQR.min.js na mesma pasta do index.html, atualize a página (Ctrl+F5) e tente de novo."
      : (motivo === "erro" ? "Deu erro ao desenhar as páginas para procurar o QR Code." : "Não achei QR Code de Pix nas páginas do PDF.");
    avisos.push(`${porque} Você pode colar o Pix copia e cola de cada parcela abaixo, ou lançar sem Pix.${detalhe}`);
  } else if(!pareia){
    avisos.push(`Achei ${linhas.length} boletos mas ${pixes.length} QR Codes de Pix. Por segurança, o Pix não foi ligado às parcelas: cole o copia e cola de cada uma abaixo, ou lance sem Pix.${detalhe}`);
  }

  const boletos = [];
  linhas.forEach((d, i) => {
    const valor = Number(d.slice(37, 47)) / 100;
    const vencimento = vencimentoDoFator(d.slice(33, 37));
    if(!(valor > 0) || !vencimento){
      avisos.push(`O boleto ${i + 1} do PDF não traz valor ou vencimento na linha digitável e foi ignorado.`);
      return;
    }
    boletos.push({ codigoBarras: d, valor, vencimento, pix: pareia ? pixes[i] : "" });
  });
  boletos.sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  return { boletos, avisos };
}

/* QR Code (SVG) a partir do Pix copia e cola, desenhado aqui mesmo com a
   biblioteca qrcode-generator. Se ela não tiver carregado, devolve "" e a
   tela mostra só o botão de copiar. */
const _qrSvgCache = new Map();
function qrSvgDoPix(texto){
  if(!texto) return "";
  if(typeof window.qrcode !== "function"){ pedirQrcodeBiblioteca(); return ""; }
  if(_qrSvgCache.has(texto)) return _qrSvgCache.get(texto);
  let svg = "";
  try {
    const qr = window.qrcode(0, "M");
    qr.addData(texto);
    qr.make();
    const n = qr.getModuleCount();
    const borda = 4;
    let d = "";
    for(let r = 0; r < n; r++){
      for(let c = 0; c < n; c++){
        if(qr.isDark(r, c)) d += `M${c + borda} ${r + borda}h1v1h-1z`;
      }
    }
    const tam = n + borda * 2;
    svg = `<svg viewBox="0 0 ${tam} ${tam}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="QR Code do Pix" shape-rendering="crispEdges" style="display:block;width:100%;height:auto;"><rect width="${tam}" height="${tam}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  } catch(e){ svg = ""; }
  _qrSvgCache.set(texto, svg);
  return svg;
}

function pixQrHtml(m){
  const svg = qrSvgDoPix(m.pixCopiaCola);
  if(!svg) return "";
  return `
    <details style="margin-top:8px;">
      <summary style="cursor:pointer;font-size:13px;font-weight:600;color:var(--ink);">Pagar com Pix (QR Code)</summary>
      <div style="margin-top:8px;display:flex;flex-direction:column;gap:8px;align-items:flex-start;">
        <div style="background:#fff;padding:6px;border-radius:10px;border:1px solid var(--line, #e5e0d3);width:min(240px,100%);box-sizing:border-box;">${svg}</div>
        <p style="font-size:12.5px;color:var(--slate);margin:0;">No app do seu banco, escolha Pix e leia o QR Code. Ou toque em "Copiar Pix" e use a opção "Pix copia e cola".</p>
      </div>
    </details>`;
}

/* Aviso na aba Financeiro da família: o comprovante vai pra secretaria. */
function avisoComprovanteHtml(student){
  const msg = `Olá! Estou enviando o comprovante de pagamento do(a) ${student?.nome || "aluno(a)"}.`;
  return `
    <div class="teacher-panel" style="margin:12px 0;">
      <h3>Já pagou?</h3>
      <p class="section-eyebrow">Envie o comprovante de pagamento para a secretaria da unidade, pelo WhatsApp, para darmos baixa no sistema. Enquanto a secretaria não der a baixa, a cobrança continua aparecendo como pendente.</p>
      ${SECRETARIA_WHATSAPP.map(escola => `
        <a class="secretaria-option" style="text-decoration:none;margin-top:8px;" href="${whatsappLinkComTexto(escola.numero, msg)}" target="_blank" rel="noopener">
          <span class="secretaria-option-icon secretaria-option-icon-foto">${avatarHtml(escola.foto, "?")}</span>
          <span>
            <span class="secretaria-option-name">${escapeHtml(escola.nome)}</span>
            <span class="secretaria-option-desc">Enviar comprovante pelo WhatsApp</span>
          </span>
          ${ICONS.chevronRight}
        </a>`).join("")}
    </div>`;
}

/* Exclui UMA cobrança do aluno. Se ela era de um carnê e nenhuma outra
   parcela usa o mesmo PDF, o PDF guardado também é apagado. */
async function excluirMensalidadeDoAluno(aluno, alvo){
  const mensalidades = (aluno.financeiro.mensalidades || []).filter(m => m.id !== alvo.id);
  await updateDoc(doc(db, "alunos", aluno.id), { "financeiro.mensalidades": mensalidades });
  aluno.financeiro.mensalidades = mensalidades;
  if(alvo.boletoArquivoId && !mensalidades.some(m => m.boletoArquivoId === alvo.boletoArquivoId)){
    try { await apagarArquivoBoleto(alvo.boletoArquivoId, alvo.boletoArquivoPartes); }
    catch(e){ console.warn("Não consegui apagar o PDF do carnê:", e?.code || e); }
  }
}

/* ---------- gravar / ler / apagar o PDF do carnê ---------- */
async function salvarArquivoBoleto({ alunoId, escolaId, arquivo }){
  const dados = await lerArquivoComoDataUrl(arquivo);
  const partes = [];
  for(let i = 0; i < dados.length; i += BOLETO_ARQ_PARTE_TAMANHO) partes.push(dados.slice(i, i + BOLETO_ARQ_PARTE_TAMANHO));
  const id = doc(collection(db, "boletosArquivos")).id;
  // tudo ou nada: ou todos os pedaços entram, ou nenhum
  const batch = writeBatch(db);
  partes.forEach((parte, i) => {
    batch.set(doc(db, "boletosArquivos", `${id}_${i}`), {
      arquivoId: id, alunoId, escolaId, ordem: i, nome: arquivo.name || "carne.pdf", parte,
    });
  });
  await batch.commit();
  return { id, partes: partes.length };
}

async function apagarArquivoBoleto(arquivoId, partes){
  const batch = writeBatch(db);
  for(let i = 0; i < (Number(partes) || 1); i++) batch.delete(doc(db, "boletosArquivos", `${arquivoId}_${i}`));
  await batch.commit();
}

/* Usado ao excluir o aluno: leva junto os PDFs de carnê dele. */
async function apagarBoletosDoAluno(alunoId, escolaId){
  const snaps = await getDocs(query(
    collection(db, "boletosArquivos"),
    where("escolaId", "==", escolaId),
    where("alunoId", "==", alunoId),
  ));
  for(let i = 0; i < snaps.docs.length; i += 400){
    const batch = writeBatch(db);
    snaps.docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
    await batch.commit();
  }
}

async function baixarArquivoBoleto(arquivoId, partes, nome){
  const snaps = await Promise.all(
    Array.from({ length: Number(partes) || 1 }, (_, i) => getDoc(doc(db, "boletosArquivos", `${arquivoId}_${i}`)))
  );
  if(snaps.some(s => !s.exists())) throw new Error("boleto-incompleto");
  const blob = dataUrlParaBlob(snaps.map(s => s.data().parte).join(""));
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome || "carne.pdf";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/* Bloco "Importar carnê" da aba Financeiro > Lançar cobrança. Usa o aluno
   escolhido no quadro "Nova cobrança" logo acima. */
function financeiroCarneView(){
  return `
    <p class="section-eyebrow">Um PDF com vários boletos (carnê) vira uma cobrança por boleto, de uma vez.</p>
    <div class="card" style="margin-top:10px;">
      <p class="teacher-label" style="margin-bottom:6px;">Aluno</p>
      ${financeiroEscolhaAlunoHtml()}
    </div>
    ${financeiroCarneHtml()}`;
}

function financeiroCarneHtml(){
  const aluno = (state.instAlunos || []).find(a => a.id === state.finCobrancaAlunoId);
  const lista = state.finCarneBoletos;
  const ocupado = state.finCarneLendo || state.finCarneSalvando;
  let corpo = "";
  if(state.finCarneLendo){
    corpo = `<p style="font-size:13px;color:var(--slate);margin:10px 0 0;">${escapeHtml(state.finCarneProgresso || "Lendo o carnê…")}</p>`;
  } else if(lista && lista.length){
    const total = lista.reduce((s, b) => s + b.valor, 0);
    const comPix = lista.filter(b => b.pix).length;
    const linhas = lista.map((b, i) => `
      <div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:13.5px;">
        <span style="color:var(--ink);font-weight:600;">${i + 1}/${lista.length} · ${escapeHtml(competenciaLabel(b.vencimento.slice(0, 7)))}</span>
        <span style="display:flex;align-items:center;gap:8px;color:var(--slate);">${escapeHtml(formatarMoeda(b.valor))} · vence ${escapeHtml(formatarDataBr(b.vencimento))} · ${b.pix ? "com Pix" : "sem Pix"}
          <button type="button" class="attendance-btn" data-action="remover-fin-carne-item" data-i="${i}" ${ocupado ? "disabled" : ""} aria-label="Tirar este boleto do lançamento" title="Tirar este boleto do lançamento">${ICONS.trash}</button>
        </span>
        ${b.pix ? "" : `<input type="text" class="teacher-text-input" style="flex:1 1 100%;margin:0;" placeholder="Colar o Pix copia e cola desta parcela (opcional)" data-fin-carne-pix="${i}" ${ocupado ? "disabled" : ""} />`}
      </div>`).join("");
    corpo = `
      <p class="section-eyebrow" style="margin:10px 0 6px;">Achei ${lista.length} boleto(s), total ${escapeHtml(formatarMoeda(total))}, Pix em ${comPix} de ${lista.length}. Confira e lance. Para não lançar algum boleto, toque na lixeira dele.</p>
      <div class="card flush" style="max-height:300px;overflow-y:auto;">${linhas}</div>
      ${(state.finCarneAvisos || []).map(a => `<p style="font-size:12.5px;color:var(--slate);margin:8px 0 0;">${escapeHtml(a)}</p>`).join("")}
      ${aluno ? "" : `<p style="font-size:12.5px;color:var(--slate);margin:8px 0 0;">Escolha o aluno, acima, antes de lançar.</p>`}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
        <button type="button" class="teacher-primary-btn" style="margin:0;" data-action="lancar-fin-carne" ${(!aluno || ocupado) ? "disabled" : ""}>${state.finCarneSalvando ? "Salvando…" : `Lançar ${lista.length} cobranças${aluno ? ` para ${escapeHtml(primeiroNome(aluno.nome))}` : ""}`}</button>
        <button type="button" class="btn-secondary" style="margin:0;" data-action="cancelar-fin-carne" ${ocupado ? "disabled" : ""}>Cancelar</button>
      </div>`;
  }
  return `
    <div class="card" style="margin-top:12px;">
      <p class="teacher-label" style="margin-bottom:6px;">PDF do carnê</p>
      <p style="font-size:12.5px;color:var(--slate);margin:0 0 8px;">Cria uma cobrança por boleto, com o código de barras, o valor, o vencimento e o Pix copia e cola de cada parcela. O PDF do carnê fica guardado para a família baixar.</p>
      <label class="pendente-contrato-anexar">
        ${ICONS.upload} <span>${state.finCarneArquivo ? escapeHtml(state.finCarneArquivo.name) : "Escolher PDF do carnê"}</span>
        <input type="file" accept="application/pdf" data-fin-carne-pdf="1" style="display:none;" ${ocupado ? "disabled" : ""} />
      </label>
      ${corpo}
      ${state.finCarneErro ? `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin-top:8px;">${escapeHtml(state.finCarneErro)}</p>` : ""}
      ${state.finCarneMensagem ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(state.finCarneMensagem)}</p>` : ""}
    </div>`;
}

function resetarFormCobrancaFin(){
  state.finCobrancaAlunoId = "";
  state.finCobrancaBusca = "";
  state.finCobrancaCompetencia = competenciaAtual();
  state.finCobrancaValor = "";
  state.finCobrancaVencimento = "";
  state.finCobrancaForma = "boleto";
  state.finCobrancaPixTipo = "copiaCola";
  state.finCobrancaBoletoComPix = false;
  state.finCobrancaLinkCartao = "";
  state.finCobrancaPix = "";
  state.finCobrancaCodigoBarras = "";
  state.finCobrancaBoletoArquivo = null;
  state.finCobrancaErro = "";
  state.finCobrancaMensagem = "";
  state.finCarneArquivo = null;
  state.finCarneBoletos = null;
  state.finCarneAvisos = [];
  state.finCarneErro = "";
  state.finCarneMensagem = "";
}

/* Quando a família passa a ver uma cobrança: a partir do dia 01 do mês de
   referência (competência). A secretaria pode lançar antes — só aparece
   pra família (aba Financeiro, calendário e pop-up) no dia 01. Cobrança
   lançada depois do dia 01 aparece na hora. */
function cobrancaDisponivelParaFamilia(m){
  if(!/^\d{4}-\d{2}$/.test(m.competencia || "")) return true;
  return hojeISO() >= `${m.competencia}-01`;
}

function cobrancasDisponiveisDoAluno(aluno){
  return (aluno?.financeiro?.mensalidades || []).filter(cobrancaDisponivelParaFamilia);
}

/* Botões de "Baixar boleto" / "Copiar Pix" / "Copiar código de barras"
   embaixo de uma cobrança, só com o que estiver preenchido. Usado tanto
   na ficha do aluno (secretaria) quanto na aba Financeiro da família. */
function anexosMensalidadeHtml(m, opcoes = {}){
  const partes = [];
  if(m.boletoPdfDados){
    partes.push(`<a href="${escapeHtml(m.boletoPdfDados)}" download="${escapeHtml(m.boletoPdfNome || "boleto.pdf")}" class="btn-secondary" style="text-decoration:none;">${ICONS.fileText} Boleto (PDF)</a>`);
  }
  if(m.boletoArquivoId){
    const baixando = state.boletoBaixando === m.boletoArquivoId;
    partes.push(`<button type="button" class="btn-secondary" data-action="baixar-boleto-arquivo" data-arq="${escapeHtml(m.boletoArquivoId)}" data-partes="${escapeHtml(String(m.boletoArquivoPartes || 1))}" data-nome="${escapeHtml(m.boletoPdfNome || "carne.pdf")}" ${baixando ? "disabled" : ""}>${ICONS.fileText} ${baixando ? "Baixando…" : "Baixar carnê (PDF)"}</button>`);
  }
  if(m.pixCopiaCola){
    partes.push(`<button type="button" class="btn-secondary" data-action="copiar-texto" data-copiar="${escapeHtml(m.pixCopiaCola)}">Copiar Pix</button>`);
  }
  if(m.codigoBarras){
    partes.push(`<button type="button" class="btn-secondary" data-action="copiar-texto" data-copiar="${escapeHtml(m.codigoBarras)}">Copiar código de barras</button>`);
  }
  if(m.formaPagamento === "pix" && m.pixTipo === "chaveEscola" && !m.pixCopiaCola){
    partes.push(`<span class="pill" style="pointer-events:none;">${ICONS.fileText} Pix com a chave da escola</span>`);
  }
  if(m.linkPagamento){
    partes.push(`<a href="${escapeHtml(m.linkPagamento)}" target="_blank" rel="noopener" class="btn-secondary" style="text-decoration:none;">${ICONS.fileText} Link de pagamento</a>`);
  }
  if(!partes.length) return "";
  const qr = opcoes.qr && m.pixCopiaCola && m.status !== "pago" ? pixQrHtml(m) : "";
  return `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">${partes.join("")}</div>${qr}`;
}

function formatarMoeda(n){
  return "R$" + (Number(n) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatarDataBr(iso){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return "—";
  const [ano, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${ano}`;
}

const MESES_COMPETENCIA = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];

function competenciaAtual(){
  const hoje = new Date();
  return `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}`;
}

function competenciaLabel(c){
  const m = /^(\d{4})-(\d{2})$/.exec(c || "");
  if(!m) return c || "—";
  const nome = MESES_COMPETENCIA[Number(m[2]) - 1];
  return nome ? `${nome}/${m[1]}` : c;
}

function formaPagamentoLabel(f){
  return { boleto: "Boleto", dinheiro: "Dinheiro", pix: "Pix", cartao: "Cartão" }[f] || "—";
}

/* <select> de "Forma de pagamento" usado tanto ao lançar uma cobrança
   (forma esperada — decide se mostra o campo de Pix ou de boleto) quanto
   ao dar baixa (forma como foi realmente paga). */
function selectFormaPagamentoHtml(id, valorAtual){
  const opcoes = [
    { valor: "boleto", texto: "Boleto" },
    { valor: "pix", texto: "Pix" },
    { valor: "cartao", texto: "Cartão" },
    { valor: "dinheiro", texto: "Dinheiro" },
  ];
  return `<select id="${id}" class="teacher-text-input" style="margin:0;flex:1 1 140px;">${opcoes
    .map(o => `<option value="${o.valor}" ${valorAtual === o.valor ? "selected" : ""}>${o.texto}</option>`)
    .join("")}</select>`;
}

/* Campos extras do formulário de "Lançar cobrança" que dependem da forma
   de pagamento escolhida — mesma lógica usada tanto na sub-aba Financeiro
   da instituição quanto na ficha do aluno, então fica num lugar só.
     pix    → escolhe entre "Pix copia e cola" (pede o código) ou "Chave
              Pix da escola" (nada pra preencher, é a chave fixa da unidade)
     boleto → código de barras + PDF, com a opção de incluir também um
              Pix copia e cola pra quem quiser pagar por ele em vez do boleto
     cartão → link de pagamento (ex.: link da maquininha/gateway)
   `prefix` vira o id dos campos (ex.: "fin-cobranca" ou "aluno-fin") pra
   bater com os ids já usados nos listeners de input/change/arquivo. */
function camposFormaPagamentoHtml(prefix, forma, v){
  if(forma === "pix"){
    const pixTipo = v.pixTipo || "copiaCola";
    return `
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:center;">
        <span style="font-size:12.5px;color:var(--slate);">Tipo de Pix</span>
        <select id="${prefix}-pix-tipo" class="teacher-text-input" style="margin:0;flex:1 1 200px;">
          <option value="copiaCola" ${pixTipo === "copiaCola" ? "selected" : ""}>Pix copia e cola</option>
          <option value="chaveEscola" ${pixTipo === "chaveEscola" ? "selected" : ""}>Chave Pix da escola</option>
        </select>
      </div>
      ${pixTipo === "copiaCola"
        ? `<div style="margin-top:8px;"><input id="${prefix}-pix" type="text" class="teacher-text-input" style="width:100%;margin:0;" placeholder="Código Pix copia e cola" value="${escapeHtml(v.pix)}" /></div>`
        : `<p style="font-size:12.5px;color:var(--slate);margin-top:8px;">A família paga com a chave Pix já cadastrada da escola — nada pra preencher aqui.</p>`}`;
  }
  if(forma === "boleto"){
    const comPix = !!v.boletoComPix;
    return `
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
        <input id="${prefix}-codigo-barras" type="text" class="teacher-text-input" style="flex:1 1 220px;margin:0;" placeholder="Código de barras do boleto (opcional)" value="${escapeHtml(v.codigoBarras)}" />
      </div>
      <div style="margin-top:8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <label class="pendente-contrato-anexar">
          ${ICONS.upload} <span>${v.boletoArquivo ? escapeHtml(v.boletoArquivo.nome) : "Anexar PDF do boleto (opcional)"}</span>
          <input type="file" accept="application/pdf" data-${prefix}-boleto="1" style="display:none;" ${v.boletoLendo ? "disabled" : ""} />
        </label>
        ${v.boletoLendo ? `<span style="font-size:12px;color:var(--slate);">Lendo o boleto (código de barras e Pix)…</span>` : ""}
      </div>
      <label style="display:flex;align-items:center;gap:6px;margin-top:10px;font-size:13px;color:var(--ink);cursor:pointer;">
        <input type="checkbox" data-action="toggle-${prefix}-boleto-pix" ${comPix ? "checked" : ""} />
        Incluir também um Pix copia e cola
      </label>
      ${comPix ? `<div style="margin-top:8px;"><input id="${prefix}-pix" type="text" class="teacher-text-input" style="width:100%;margin:0;" placeholder="Código Pix copia e cola" value="${escapeHtml(v.pix)}" /></div>` : ""}`;
  }
  if(forma === "cartao"){
    return `
      <div style="margin-top:8px;">
        <input id="${prefix}-link-cartao" type="url" class="teacher-text-input" style="width:100%;margin:0;" placeholder="Link para pagamento" value="${escapeHtml(v.linkCartao)}" />
      </div>`;
  }
  return "";
}

function diasAtraso(vencimentoIso){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(vencimentoIso || "")) return 0;
  const venc = new Date(vencimentoIso + "T00:00:00");
  const hoje = new Date(dataDeHojeISO() + "T00:00:00");
  return Math.max(0, Math.round((hoje - venc) / 86400000));
}

/* Dias corridos desde uma data ISO ("AAAA-MM-DD") até hoje. Usado pra
   filtrar "Cobranças dos últimos 30 dias" na aba Financeiro. */
function diasDesde(dataIso){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(dataIso || "")) return Infinity;
  const data = new Date(dataIso + "T00:00:00");
  const hoje = new Date(dataDeHojeISO() + "T00:00:00");
  return Math.round((hoje - data) / 86400000);
}

function mensalidadeEstaAtrasada(m){
  return m.status === "pendente" && m.vencimento && m.vencimento < dataDeHojeISO();
}

/* Resumo exibido no cartão do aluno/responsável e na ficha da secretaria —
   sempre recalculado a partir de financeiro.mensalidades. */
function resumoFinanceiroAluno(financeiro){
  const mensalidades = Array.isArray(financeiro?.mensalidades) ? financeiro.mensalidades : [];
  const pendentes = mensalidades
    .filter(m => m.status === "pendente")
    .sort((a, b) => (a.vencimento || "").localeCompare(b.vencimento || ""));
  const atrasada = pendentes.find(mensalidadeEstaAtrasada);
  const proximaM = atrasada || pendentes[0] || null;

  let status = "—";
  if(atrasada) status = `Atrasada há ${diasAtraso(atrasada.vencimento)} dia(s)`;
  else if(proximaM) status = "Em dia";
  else if(mensalidades.length > 0) status = "Em dia";

  return {
    status,
    atrasada: !!atrasada,
    proxima: proximaM ? `${competenciaLabel(proximaM.competencia)} · vence em ${formatarDataBr(proximaM.vencimento)}` : "—",
    valor: proximaM ? formatarMoeda(proximaM.valor) : "—",
    historico: mensalidades.slice().sort((a, b) => (b.vencimento || "").localeCompare(a.vencimento || "")),
  };
}

/* ================================================================== */
/* Autenticação                                                         */
/* ================================================================== */
onAuthStateChanged(auth, async (user) => {
  if(!user){
    contratosResetar();
    state.authUser = null;
    state.perfil = null;
    state.fichaForm = null;
    state.alunoFicha = { alunoId: null, form: null, salvando: false, erro: "", mensagem: "" };
    state.cal = calNovoEstado();
    state.aval = avalNovoEstado();
    state.avisosPopup = { aberto: false, itens: [], vistos: [] };
    state.screen = "login";
    state.loginCarregando = false;
    render();
    return;
  }
  contratosResetar();
  state.authUser = user;
  state.cal = calNovoEstado();
    state.aval = avalNovoEstado();
  state.avisosPopup = { aberto: false, itens: [], vistos: [] };
  state.screen = "carregando";
  render();
  try {
    const perfilSnap = await getDoc(doc(db, "usuarios", user.uid));
    if(!perfilSnap.exists()){
      throw new Error("Não encontramos um cadastro para este acesso. Fale com a secretaria.");
    }
    state.perfil = perfilSnap.data();
    state.fichaForm = null;
    state.alunoFicha = { alunoId: null, form: null, salvando: false, erro: "", mensagem: "" };
    await carregarDadosDoPerfil();
    state.loginErro = "";
  } catch(err){
    console.error(err);
    state.loginErro = mensagemErroCarregamento(err);
    await signOut(auth);
    return; // onAuthStateChanged será chamado de novo com user=null
  }
  render();
});

/* Traduz o erro de carregar o perfil (logo após o login) pra uma frase
   em português. Diferencia dois tipos de erro:
   - os que a GENTE lança de propósito (ex.: "Fale com a secretaria") —
     esses não têm `.code`, já vêm prontos, então é só usar a mensagem;
   - os que o Firestore lança sozinho (têm `.code`, tipo "unavailable")
     — esses vinham em inglês, direto da biblioteca, e apareciam crus na
     tela. Agora ganham uma tradução.
   Sem essa distinção, um erro de conexão aparecia como "Failed to get
   document because the client is offline." direto pro usuário. */
function mensagemErroCarregamento(err){
  if(!err?.code) return err?.message || "Não foi possível carregar seus dados. Tente novamente.";
  if(err.code === "unavailable"){
    return "Não conseguimos falar com o servidor agora. Verifique sua internet (tente outra rede, se puder) e entre de novo. Se continuar acontecendo, avise o suporte técnico.";
  }
  if(err.code === "permission-denied"){
    return "O servidor recusou o acesso (permission-denied). Fale com o suporte técnico.";
  }
  return `Não foi possível carregar seus dados agora (${err.code}). Tente novamente.`;
}

function mensagemErroFirebase(code){
  const mapa = {
    "auth/invalid-email": "E-mail inválido.",
    "auth/user-disabled": "Este acesso está desativado. Fale com a secretaria.",
    "auth/user-not-found": "E-mail ou senha incorretos.",
    "auth/wrong-password": "E-mail ou senha incorretos.",
    "auth/invalid-credential": "E-mail ou senha incorretos.",
    "auth/too-many-requests": "Muitas tentativas. Aguarde um momento e tente novamente.",
    "auth/network-request-failed": "Falha de conexão. Verifique sua internet.",
    "auth/email-already-in-use": "Já existe um usuário com este e-mail.",
    "auth/weak-password": "A senha provisória precisa ter pelo menos 6 caracteres.",
    "auth/missing-password": "Informe uma senha provisória.",
  };
  return mapa[code] || "Não foi possível concluir. Tente novamente.";
}

/* ================================================================== */
/* Render dispatcher                                                    */
/* ================================================================== */
/* Redesenha a tela e devolve o foco ao campo que estava ativo (útil quando
   o render é disparado ao sair de um campo, para o próximo clique não se perder). */
function renderPreservandoFoco(){
  const a = document.activeElement;
  let seletor = "";
  if(a && a !== document.body){
    if(a.dataset && a.dataset.contratoField) seletor = `[data-contrato-field="${a.dataset.contratoField}"]`;
    else if(a.dataset && a.dataset.contratoSelect) seletor = `[data-contrato-select="${a.dataset.contratoSelect}"]`;
    else if(a.dataset && a.dataset.renovField) seletor = `[data-renov-field="${a.dataset.renovField}"]`;
    else if(a.id) seletor = `#${a.id}`;
  }
  render();
  if(seletor){
    const novo = document.querySelector(seletor);
    if(novo) novo.focus();
  }
}

function render(){
  // Guarda a rolagem do corpo da ficha do aluno (e da barra de abas) e devolve depois:
  // o render() recria o HTML inteiro, e sem isso a ficha "pulava" pro topo toda vez que
  // algo carregava (turmas, responsáveis, contratos) — inclusive no meio de um toque.
  const corpoAntes = document.querySelector(".aluno-modal-corpo");
  const abasAntes = document.querySelector(".am-aba-barra");
  const rolagem = corpoAntes ? corpoAntes.scrollTop : 0;
  const rolagemAbas = abasAntes ? abasAntes.scrollLeft : 0;
  renderCompleto();
  if(rolagem){ const c = document.querySelector(".aluno-modal-corpo"); if(c) c.scrollTop = rolagem; }
  if(rolagemAbas){ const b = document.querySelector(".am-aba-barra"); if(b) b.scrollLeft = rolagemAbas; }
}

function renderCompleto(){
  const telasComLogin = ["aluno", "familia", "professor", "instituicao", "escola-picker"];
  if(telasComLogin.includes(state.screen) && dev.emManutencao()){
    app.innerHTML = dev.telaManutencao();
    edubug.sincronizar();
    return;
  }
  renderBase();
  const faixa = dev.bannerHtml();
  if(faixa) app.insertAdjacentHTML("afterbegin", faixa);
  const popup = dev.popupHtml();
  if(popup) app.insertAdjacentHTML("beforeend", popup);
  edubug.sincronizar();   // botão flutuante do Edubug (fica fora do #app)
}

function renderBase(){
  if(state.screen === "login") app.innerHTML = renderLogin();
  else if(state.screen === "carregando") app.innerHTML = renderCarregando();
  else if(state.screen === "escola-picker") app.innerHTML = renderEscolaPicker();
  else if(state.screen === "aluno") app.innerHTML = renderAluno();
  else if(state.screen === "familia") app.innerHTML = renderFamilia();
  else if(state.screen === "instituicao") app.innerHTML = renderInstituicao();
  else if(state.screen === "professor") app.innerHTML = renderProfessor();
}

function renderCarregando(){
  return `
  <div class="screen sign-in-screen">
    <div class="login-box modern-login-box" style="text-align:center;">
      <div class="login-logo-wrap"><img class="login-logo" src="imgs/logoeduca.jpeg" alt="Logo Educa+" /></div>
      <p style="color:var(--cream);margin-top:18px;">Carregando seus dados…</p>
    </div>
  </div>`;
}

function renderSecretariaModal(){
  if(!state.secretariaModalOpen) return "";
  const cards = SECRETARIA_WHATSAPP.map(escola => `
    <button type="button" class="secretaria-option" data-action="whatsapp-secretaria" data-escola="${escola.id}">
      <span class="secretaria-option-icon secretaria-option-icon-foto">${avatarHtml(escola.foto, "?")}</span>
      <span>
        <span class="secretaria-option-name">${escapeHtml(escola.nome)}</span>
        <span class="secretaria-option-desc">Abrir WhatsApp da secretaria</span>
      </span>
      ${ICONS.chevronRight}
    </button>`).join("");

  return `
  <div class="secretaria-modal-backdrop" data-action="close-secretaria-modal">
    <div class="secretaria-modal" role="dialog" aria-modal="true" aria-label="Falar com a secretaria" data-action="noop">
      <div class="secretaria-modal-head">
        <h2>Falar com a secretaria</h2>
        <button type="button" class="secretaria-modal-close" data-action="close-secretaria-modal" aria-label="Fechar">${ICONS.close}</button>
      </div>
      <p class="secretaria-modal-desc">Em qual unidade você (ou seu filho) está matriculado?</p>
      <div class="secretaria-options">${cards}</div>
    </div>
  </div>`;
}

function renderLogin(){
  return `
  <div class="screen sign-in-screen">
    <div class="login-box modern-login-box">
      <form id="login-form" class="login-card modern-login-card" novalidate>
        <div class="login-logo-wrap">
          <img class="login-logo" src="imgs/logoeduca.jpeg" alt="Logo Educa+" />
        </div>
        <div class="login-fields">
          <label class="sr-only" for="login-identifier">Informe seu e-mail</label>
          <input id="login-identifier" class="field-input modern-field-input" type="text" autocomplete="username" inputmode="email" placeholder="Informe seu e-mail" />
          <label class="sr-only" for="login-password">Senha</label>
          <input id="login-password" class="field-input modern-field-input" type="password" autocomplete="current-password" placeholder="Senha" />
          <p id="login-error" class="login-error" aria-live="polite">${escapeHtml(state.loginErro)}</p>
          ${state.loginAviso ? `<p class="login-error" style="color:#8fd0a5;" aria-live="polite">${escapeHtml(state.loginAviso)}</p>` : ""}
        </div>
        <div class="login-divider"></div>
        <button type="submit" class="btn-gold modern-sign-in-btn" ${state.loginCarregando ? "disabled" : ""}>${state.loginCarregando ? "Entrando…" : "Entrar"}</button>
        <div class="forgot-row modern-forgot-row">
          <button type="button" class="link-btn" data-action="forgot-password">Esqueci minha senha</button>
        </div>
        <p class="login-foot modern-login-foot">Precisa de acesso? <button type="button" class="inline-link" data-action="contact-secretaria">Fale com a secretaria.</button></p>
      </form>
    </div>
    ${renderSecretariaModal()}
  </div>`;
}


/* Foto que aparece no cabeçalho da tela inicial, ao lado do nome (canto
   direito). Aluno e professor usam a foto do gênero; a equipe usa a foto
   da secretaria da unidade aberta; responsável cai nas iniciais. */
function fotoSecretariaDaEscola(escola){
  const nome = (escola?.nome || "").toLowerCase();
  if(nome.includes("salto")) return SECRETARIA_WHATSAPP.find(e => e.id === "salto")?.foto || "";
  if(nome.includes("prata")) return SECRETARIA_WHATSAPP.find(e => e.id === "prata")?.foto || "";
  return "";
}

function iniciaisDoNome(nome){
  return (nome || "?").trim().split(/\s+/).map(p => p[0]).slice(0,2).join("").toUpperCase() || "?";
}

function headerFotoHtml(fotoUrl, nome){
  return avatarHtml(fotoUrl, iniciaisDoNome(nome), "avatar-foto-cabecalho");
}

function greeting(name){
  const hour = new Date().getHours();
  const period = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  return `${period}, ${(name || "").split(" ")[0]}!`;
}

function classStatus(){
  const hour = new Date().getHours();
  if(hour < 14) return { label: "Programação de hoje", message: "Confira seu calendário para as próximas atividades.", tone: "gold" };
  if(hour < 15) return { label: "Atividade em andamento", message: "", tone: "green" };
  if(hour < 16) return { label: "Atividade em andamento", message: "", tone: "green" };
  return { label: "Programação de hoje", message: "Confira seu calendário para as próximas atividades.", tone: "gold" };
}

function classStatusCard(student, forFamily = false){
  const status = classStatus();
  return `
    <section class="course-agenda">
      <div class="course-agenda-head">
        <div><div class="course-agenda-label">${forFamily ? `Atividades de ${escapeHtml(student.nome.split(" ")[0])}` : "Minhas atividades de hoje"}</div><div class="course-agenda-subtitle">${escapeHtml(student.turma)}</div></div>
        <span class="course-live ${status.tone === "green" ? "active" : ""}">${status.tone === "green" ? (forFamily ? "Presente agora" : "Em andamento") : "Agenda do dia"}</span>
      </div>
    </section>`;
}

/* ---------------- ESCOLA PICKER (perfis institucionais com mais de uma unidade) ---------------- */
function renderEscolaPicker(){
  const escolas = state.data.escolas;
  const jaTemEscolaAberta = !!(state.escolaSelecionadaId && escolas[state.escolaSelecionadaId]);
  const cards = Object.keys(escolas).map(id => `
    <button class="picker-card ${id === state.escolaSelecionadaId ? "picker-card-active" : ""}" data-action="select-escola" data-escola="${id}">
      <div class="picker-icon">${ICONS.pin}</div>
      <div>
        <div class="picker-card-title">${escapeHtml(escolas[id].nome)}</div>
        <div class="picker-card-desc">${escapeHtml(escolas[id].uf)}</div>
      </div>
      <div class="picker-cta">${id === state.escolaSelecionadaId ? "Unidade atual" : "Entrar"} ${ICONS.chevronRight}</div>
    </button>`).join("");

  return `
  <div class="screen">
    <div class="picker-box narrow">
      <button class="back-btn" data-action="${jaTemEscolaAberta ? "cancel-escola-picker" : "logout"}">${ICONS.chevronLeft} ${jaTemEscolaAberta ? "Voltar" : "Sair"}</button>
      <h1 class="picker-title">Qual unidade você acessa?</h1>
      <p class="picker-desc">Selecione a escola para carregar as turmas e o financeiro certos.</p>
      <div class="picker-grid">${cards}</div>
    </div>
  </div>`;
}

/* ---------------- SHELL (sidebar + main) ---------------- */
/* ---------------- BUSCA DE MÓDULOS E FUNCIONALIDADES ----------------
   Caixa de busca no topo das telas do professor e da secretaria. Procura
   num catálogo (título, descrição e palavras-chave) e leva direto à aba.
   Só aparecem módulos que existem no menu da pessoa (respeita os módulos
   bloqueados pelo Painel Dev). */
const BUSCA_MODULOS = {
  instituicao: [
    { tab:"turmas", titulo:"Turmas", desc:"Ver turmas e alunos, criar ou editar turma, ver chamadas.", kw:"classe sala presenca chamada criar turma lista alunos professor" },
    { tab:"cursos", titulo:"Cursos e turmas", desc:"Cursos, combos, modalidades, salas e dados de cada turma.", kw:"curso combo modalidade sala cadastrar curso personalizar" },
    { tab:"calendario", titulo:"Calendário", desc:"Eventos, feriados, trimestres e dias sem aula para toda a escola.", kw:"evento feriado recesso data trimestre aviso importar feriados agenda" },
    { tab:"horarios", titulo:"Horários", desc:"Grade de aulas da unidade, remarcações, dias sem aula e avisos às turmas.", kw:"grade horario aula remarcar remarcacao reposicao sala professor semana" },
    { tab:"conteudos", titulo:"Conteúdos", desc:"Ver, editar, adicionar e excluir os conteúdos de cada professor.", kw:"conteudo planejamento semestre materia plano de aula editar corrigir professor" },
    { tab:"relconteudos", titulo:"Conteúdos por turma", desc:"Relatório do que já foi trabalhado em cada turma.", kw:"relatorio conteudo visto trabalhado turma aula materia progresso cobertura" },
    { tab:"relatorio", titulo:"Relatório do dia", desc:"Resumo das aulas de hoje: quem deu aula, presença e remarcações.", kw:"hoje diario aulas dadas faltas presenca remarcacao resumo" },
    { tab:"estatisticas", titulo:"Estatísticas", desc:"Números de alunos, contratos, entradas e saídas, frequência e faltas.", kw:"grafico numeros frequencia faltas alunos ativos contratos indicadores" },
    { tab:"financeiro", titulo:"Financeiro", desc:"Lançar cobrança, Pix, boleto, carnê e acompanhar pagamentos.", kw:"cobranca mensalidade boleto pix carne pagamento pago atrasado inadimplente dinheiro qr code copia e cola" },
    { tab:"alunos", titulo:"Alunos", desc:"Alunos matriculados, ficha, turma, responsáveis e acesso de cada um.", kw:"matricula matriculado ficha cadastro aluno editar excluir transferir turma" },
    { tab:"aniversarios", titulo:"Aniversários", desc:"Aniversariantes e mensagem de parabéns pelo WhatsApp.", kw:"aniversario aniversariante parabens nascimento mensagem" },
    { tab:"solicitacoes", titulo:"Solicitações", desc:"Avisos gerais para as famílias, que aparecem no app e em Comunicados.", kw:"aviso comunicado recado familia mensagem publicar" },
    { tab:"professores", titulo:"Professores", desc:"Equipe de professores, turmas de cada um, ficha e importar turmas por PDF.", kw:"professor docente equipe vincular turma importar pdf ficha" },
    { tab:"responsaveis", titulo:"Responsáveis", desc:"Responsáveis cadastrados e os alunos vinculados a cada um.", kw:"pai mae responsavel familia vincular filho aluno contato telefone" },
    { tab:"contratos", titulo:"Contratos", desc:"Contratos dos alunos, assinatura pendente e importação de contratos em PDF.", kw:"contrato assinar assinatura pendente importar pdf ocr matricula" },
    { tab:"aval", titulo:"Avaliações", desc:"Avaliação institucional respondida por alunos e famílias, com comentários.", kw:"avaliacao institucional pesquisa satisfacao comentario nota feedback" },
    { tab:"certificados", titulo:"Certificados", desc:"Anexar e consultar certificados dos alunos por turma e módulo.", kw:"certificado modulo concluir anexar link aluno" },
    { tab:"senhas", titulo:"Senhas e login", desc:"Buscar o login e a senha de um aluno ou responsável e reenviar o acesso.", kw:"senha login acesso esqueci whatsapp reenviar recriar usuario e-mail" },
    { tab:"gestao", titulo:"Gestão > Criar cadastro", desc:"Criar cadastro de aluno, professor, responsável ou equipe com login.", kw:"criar cadastro novo aluno professor responsavel usuario equipe", sub:"cadastro" },
    { tab:"gestao", titulo:"Gestão > Senhas & acessos", desc:"Trocar senha, criar login, excluir acesso e ver quem ainda não entrou.", kw:"trocar senha criar login excluir acesso primeiro acesso aguardando sem login redefinir", sub:"acessos" },
    { tab:"perfil", titulo:"Meu perfil", desc:"Seus dados, foto, ficha pessoal e troca da sua senha.", kw:"perfil foto nome minha senha trocar senha ficha dados pessoais" },
  ],
  professor: [
    { tab:"calendario", titulo:"Calendário", desc:"Eventos, feriados e dias sem aula; crie lembretes para suas turmas.", kw:"evento feriado data aviso lembrete agenda prova" },
    { tab:"horarios", titulo:"Horários", desc:"Suas aulas do dia, da semana e do mês, e o que fazer com cada uma.", kw:"grade horario aula semana mes remarcar reposicao sala" },
    { tab:"turmas", titulo:"Turmas", desc:"Suas turmas e os alunos de cada uma; atalho para chamada e notas.", kw:"turma alunos lista classe sala" },
    { tab:"aulas", titulo:"Aulas & Chamadas", desc:"Aulas de hoje e chamada de presença dos alunos.", kw:"chamada presenca falta frequencia hoje registrar aula" },
    { tab:"conteudos", titulo:"Conteúdos", desc:"Conteúdos do semestre de cada turma; adicione, edite e exclua.", kw:"conteudo planejamento semestre materia plano de aula editar corrigir" },
    { tab:"relconteudos", titulo:"Conteúdos por turma", desc:"Relatório do que já foi trabalhado em cada turma.", kw:"relatorio conteudo visto trabalhado turma aula materia progresso cobertura" },
    { tab:"avaliacoes", titulo:"Notas & atividades", desc:"Lançar notas e atividades dos alunos.", kw:"nota atividade boletim lancar trabalho prova media" },
    { tab:"aval", titulo:"Avaliações", desc:"Avaliação institucional e comentários.", kw:"avaliacao institucional pesquisa feedback comentario" },
    { tab:"certificados", titulo:"Certificados", desc:"Anexar e consultar certificados dos alunos das suas turmas.", kw:"certificado modulo concluir anexar link aluno" },
    { tab:"suporte", titulo:"Suporte", desc:"Manuais de uso e contato direto com a secretaria pelo WhatsApp.", kw:"ajuda manual duvida problema tutorial secretaria whatsapp como fazer" },
    { tab:"perfil", titulo:"Meu perfil", desc:"Seus dados, foto, ficha pessoal e troca da sua senha.", kw:"perfil foto nome minha senha trocar senha ficha dados pessoais" },
  ],
};

function normalizarBusca(t){
  return String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function buscarModulos(consulta, navItems){
  const tokens = normalizarBusca(consulta).split(/\s+/).filter(Boolean);
  if(!tokens.length) return [];
  const disponiveis = new Map(navItems.map(i => [i.key, i]));
  const catalogo = BUSCA_MODULOS[state.screen === "professor" ? "professor" : "instituicao"];
  return catalogo
    .filter(m => disponiveis.has(m.tab))
    .map(m => {
      const titulo = normalizarBusca(m.titulo);
      const resto = normalizarBusca(`${m.desc} ${m.kw}`);
      let pontos = 0;
      for(const tk of tokens){
        if(titulo.includes(tk)) pontos += 3;
        else if(resto.includes(tk)) pontos += 1;
        else return null;   // todas as palavras precisam aparecer
      }
      return { m, pontos };
    })
    .filter(Boolean)
    .sort((a, b) => b.pontos - a.pontos)
    .slice(0, 8)
    .map(x => ({ ...x.m, icon: disponiveis.get(x.m.tab).icon }));
}

function buscaModulosPopupHtml(navItems){
  if(!state.buscaModuloPopup || (state.screen !== "instituicao" && state.screen !== "professor")) return "";
  const q = state.buscaModuloComando || "";
  const texto = q.trim();
  const achados = texto.length >= 1 ? buscarModulos(texto.replace(/\//g, " "), navItems) : [];
  const lista = achados.length
    ? achados.map(m => `
      <button type="button" class="busca-mod-item" data-action="busca-ir" data-tab="${escapeHtml(m.tab)}" data-sub="${escapeHtml(m.sub || "")}">
        <span class="busca-mod-icon">${ICONS[m.icon] || ""}</span>
        <span class="busca-mod-texto"><strong>${escapeHtml(m.titulo)}</strong><span>${escapeHtml(m.desc)}</span></span>
      </button>`).join("")
    : `<div class="busca-mod-vazio">Digite algo como “chamada”, “senha”, “gestao/acessos” ou “calendário”.</div>`;

  return `
    <div class="busca-mod-popup-backdrop" data-action="busca-popup-fechar">
      <div class="busca-mod-popup" role="dialog" aria-modal="true" aria-label="Atalho de navegação por módulo">
        <div class="busca-mod-popup-head">
          <div>
            <span class="section-eyebrow">Atalho de navegação</span>
            <h3>Ir para módulo</h3>
          </div>
          <button type="button" class="btn-icon" data-action="busca-popup-fechar" aria-label="Fechar atalho">${ICONS.close}</button>
        </div>
        <div class="search-wrap busca-mod-campo busca-mod-campo-popup">
          ${ICONS.search}
          <input class="search-input" id="busca-modulo-comando-input" placeholder="Ex.: gestao/acessos, calendário, boletos, senha" value="${escapeHtml(q)}" autocomplete="off" />
          ${q ? `<button type="button" class="busca-mod-limpar" data-action="busca-comando-limpar" aria-label="Limpar comando">${ICONS.close}</button>` : ""}
        </div>
        <div class="busca-mod-lista busca-mod-lista-popup">${lista}</div>
      </div>
    </div>`;
}

function buscaModulosHtml(navItems){
  if(state.screen !== "instituicao" && state.screen !== "professor") return "";
  const q = state.buscaModulo || "";
  let resultado = "";
  if(normalizarBusca(q).length >= 2){
    const achados = buscarModulos(q, navItems);
    resultado = `<div class="busca-mod-lista">${achados.length
      ? achados.map(m => `
        <button type="button" class="busca-mod-item" data-action="busca-ir" data-tab="${escapeHtml(m.tab)}" data-sub="${escapeHtml(m.sub || "")}">
          <span class="busca-mod-icon">${ICONS[m.icon] || ""}</span>
          <span class="busca-mod-texto"><strong>${escapeHtml(m.titulo)}</strong><span>${escapeHtml(m.desc)}</span></span>
        </button>`).join("")
      : `<div class="busca-mod-vazio">Não encontrei nada com “${escapeHtml(q.trim())}”. Tente outra palavra (por exemplo: chamada, senha, boleto, calendário)${state.screen === "professor" ? " ou abra o Suporte" : ""}.</div>`}</div>`;
  }
  return `
    <div class="busca-mod">
      <div class="search-wrap busca-mod-campo">
        ${ICONS.search}
        <input class="search-input" id="busca-modulo-input" placeholder="Buscar módulo ou funcionalidade (ex.: chamada, senha, boleto)" value="${escapeHtml(q)}" autocomplete="off" />
        ${q ? `<button type="button" class="busca-mod-limpar" data-action="busca-limpar" aria-label="Limpar busca">${ICONS.close}</button>` : ""}
        <button type="button" class="busca-mod-atalho" data-action="busca-popup-open" aria-label="Abrir atalho de navegação por caminho">Atalho</button>
      </div>
      ${resultado}
      ${buscaModulosPopupHtml(navItems)}
    </div>`;
}

const GRUPOS_NAV = {
  instituicao: [
    { titulo: "Visão geral", keys: ["inicio"] },
    { titulo: "Rotina pedagógica", keys: ["turmas", "cursos", "calendario", "horarios", "relatorio", "conteudos", "relconteudos"] },
    { titulo: "Pessoas e comunidade", keys: ["alunos", "aniversarios", "professores", "responsaveis", "solicitacoes"] },
    { titulo: "Gestão da unidade", keys: ["estatisticas", "financeiro", "contratos", "aval", "certificados", "senhas", "gestao"] },
    { titulo: "Minha conta", keys: ["perfil", "dev"] },
  ],
  professor: [
    { titulo: "Meu dia", keys: ["inicio", "calendario", "horarios", "relatorios"] },
    { titulo: "Turmas e aulas", keys: ["turmas", "aulas"] },
    { titulo: "Ensino", keys: ["conteudos", "relconteudos", "avaliacoes", "aval", "certificados"] },
    { titulo: "Ajuda e conta", keys: ["suporte", "perfil"] },
  ],
  familia: [
    { titulo: "Acompanhar aprendizagem", keys: ["calendario", "notas", "presenca", "aval", "certificados"] },
    { titulo: "Escola e documentos", keys: ["comunicados", "contratos", "ficha"] },
    { titulo: "Financeiro", keys: ["financeiro"] },
    { titulo: "Ajuda", keys: ["suporte"] },
  ],
  aluno: [
    { titulo: "Minha aprendizagem", keys: ["calendario", "notas", "presenca", "aval", "certificados"] },
    { titulo: "Vida escolar", keys: ["comunicados", "ficha"] },
    { titulo: "Ajuda", keys: ["suporte"] },
  ],
};

function gruposNavAtuais(navItems){
  const mapa = new Map(navItems.map(item => [item.key, item]));
  const grupos = GRUPOS_NAV[state.screen] || [];
  const vistos = new Set();
  const resultado = grupos.map(grupo => ({
    titulo: grupo.titulo,
    itens: grupo.keys.map(key => mapa.get(key)).filter(item => {
      if(!item || vistos.has(item.key)) return false;
      vistos.add(item.key);
      return true;
    }),
  })).filter(grupo => grupo.itens.length);
  const restantes = navItems.filter(item => !vistos.has(item.key));
  if(restantes.length) resultado.push({ titulo: "Outros", itens: restantes });
  return resultado;
}

function shell({ navItems, active, headerSub, headerTitle, headerFoto, bodyHtml, navAction, schoolBadge, schoolBadgeClickable }){
  // Bloqueio de módulos pelo painel dev (config/app > modulos)
  const rotuloAtivo = navItems.find(i => i.key === active)?.label;
  if(dev.moduloBloqueado(state.screen, active)) bodyHtml = dev.moduloIndisponivel(rotuloAtivo);
  navItems = dev.filtrarNav(state.screen, navItems);
  const navGroups = gruposNavAtuais(navItems);
  const navBtns = navGroups.map(grupo => `
    <div class="sidebar-nav-group">
      <div class="sidebar-nav-group-title">${grupo.titulo}</div>
      ${grupo.itens.map(item => `
        <button class="nav-btn ${active===item.key?'active':''}" data-action="${navAction}" data-key="${item.key}">
          ${ICONS[item.icon]} <span>${item.label}</span>
        </button>`).join("")}
    </div>`).join("");

  const mobileDrawerBtns = navGroups.map(grupo => `
    <div class="mobile-drawer-group">
      <div class="mobile-drawer-group-title">${grupo.titulo}</div>
      ${grupo.itens.map(item => `
        <button class="mobile-drawer-btn ${active===item.key?'active':''}" data-action="${navAction}" data-key="${item.key}">
          ${ICONS[item.icon]} <span>${item.label}</span>
        </button>`).join("")}
    </div>`).join("");

  return `
  <div class="shell">
    <aside class="sidebar">
      <div class="sidebar-brand sidebar-brand-logo">
        <img src="imgs/logoeduca.jpeg" alt="Educa+ Centro Educacional" />
      </div>
      ${schoolBadge ? (
        schoolBadgeClickable
          ? `<button type="button" class="sidebar-school sidebar-school-clickable" data-action="open-escola-picker" title="Trocar de unidade">${schoolBadge} ${ICONS.chevronRight}</button>`
          : `<div class="sidebar-school">${schoolBadge}</div>`
      ) : ""}
      <nav class="sidebar-nav">${navBtns}</nav>
      <button class="logout-btn" data-action="logout">${ICONS.logout} Sair</button>
    </aside>
    <main class="main">
      <div class="main-head">
        ${headerFoto ? `<div class="main-head-foto">${headerFoto}</div>` : ""}
        <div class="main-head-texto">
          <div class="main-head-sub">${headerSub}</div>
          <h1 class="main-head-title">${headerTitle}</h1>
        </div>
      </div>
      ${buscaModulosHtml(navItems)}
      ${bodyHtml}
    </main>
    <button class="mobile-menu-toggle" data-action="toggle-mobile-menu" aria-label="Abrir menu" aria-expanded="${state.mobileMenuOpen}">
      ${state.mobileMenuOpen ? ICONS.close : ICONS.menu}<span>Menu</span>
    </button>
    <div class="mobile-menu-backdrop ${state.mobileMenuOpen ? "open" : ""}" data-action="close-mobile-menu"></div>
    <nav class="mobile-drawer ${state.mobileMenuOpen ? "open" : ""}" aria-label="Menu principal">
      <div class="mobile-drawer-head"><strong>Menu</strong><button data-action="close-mobile-menu" aria-label="Fechar menu">${ICONS.close}</button></div>
      ${schoolBadge ? (
        schoolBadgeClickable
          ? `<button type="button" class="sidebar-school sidebar-school-clickable" data-action="open-escola-picker" title="Trocar de unidade">${schoolBadge} ${ICONS.chevronRight}</button>`
          : `<div class="sidebar-school">${schoolBadge}</div>`
      ) : ""}
      <div class="mobile-drawer-nav">${mobileDrawerBtns}</div>
      <button class="mobile-drawer-logout" data-action="logout">${ICONS.logout} Sair da conta</button>
    </nav>
  </div>`;
}

/* ---------------- ALUNO DASHBOARD (login direto do aluno) ---------------- */
function renderAluno(){
  const student = state.data.aluno;
  const navItems = [
    { key:"calendario", label:"Calendário", icon:"calendar" },
    { key:"notas", label:"Notas", icon:"cap" },
    { key:"aval", label:"Avaliações", icon:"star" },
    { key:"presenca", label:"Presença", icon:"clipboard" },
    ...(ehTurmaDeRecreacao(student.turma) ? [] : [{ key:"certificados", label:"Certificados", icon:"award" }]),
    { key:"comunicados", label:"Comunicados", icon:"megaphone" },
    ...(ehTurmaDeRecreacao(student.turma) ? [] : [{ key:"ficha", label:"Minha ficha", icon:"shield" }]),
    { key:"suporte", label:"Suporte", icon:"lifebuoy" },
  ];

  let body = "";
  if(state.alunoTab === "calendario") body = calendarioAlunoView(student, "aluno");
  else if(state.alunoTab === "notas") body = notasView(student);
  else if(state.alunoTab === "aval") body = avaliacoesAlunoView(student, "aluno");
  else if(state.alunoTab === "presenca") body = presencaView(student);
  else if(state.alunoTab === "certificados") body = certificadosView(student, false);
  else if(state.alunoTab === "comunicados") body = comunicadosView(student);
  else if(state.alunoTab === "ficha") body = alunoFichaView(student, "aluno");
  else if(state.alunoTab === "suporte") body = suporte.view();

  return shell({
    navItems, active: state.alunoTab,
    headerSub: `ALUNO · ${escapeHtml(student.turma)}`, headerTitle: greeting(student.nome),
    headerFoto: headerFotoHtml(fotoDoAluno(student), student.nome),
    bodyHtml: solicitacoes.avisoFamilia("aluno", solicitacaoEscolasDaFamilia(), state.alunoTab) + classStatusCard(student) + body,
    navAction: "set-aluno-tab",
  }) + avisosPopupHtml();
}

/* ---------------- FAMÍLIA (RESPONSÁVEL) DASHBOARD ---------------- */
function renderFamilia(){
  const alunos = state.data.familiaAlunos;
  const student = alunos.find(s => s.id === state.familiaStudentId) || alunos[0];
  // Mostra a aba se pelo menos um dos filhos não for só de Recreação; ao
  // abrir num filho que é só de Recreação, certificadosView já explica.
  const algumFilhoTemCertificado = alunos.some(s => !ehTurmaDeRecreacao(s.turma));
  const navItems = [
    { key:"calendario", label:"Calendário", icon:"calendar" },
    { key:"notas", label:"Notas", icon:"cap" },
    { key:"aval", label:"Avaliações", icon:"star" },
    { key:"presenca", label:"Presença", icon:"clipboard" },
    ...(algumFilhoTemCertificado ? [{ key:"certificados", label:"Certificados", icon:"award" }] : []),
    { key:"financeiro", label:"Financeiro", icon:"wallet" },
    { key:"contratos", label:"Contratos", icon:"fileText" },
    { key:"comunicados", label:"Comunicados", icon:"megaphone" },
    { key:"ficha", label:"Ficha", icon:"shield" },
    { key:"suporte", label:"Suporte", icon:"lifebuoy" },
  ];

  let switcher = "";
  if(alunos.length > 1){
    switcher = `<div class="student-switch">` + alunos.map(s => `
      <button class="student-chip ${s.id===state.familiaStudentId?'active':''}" data-action="switch-student" data-id="${s.id}">
        ${avatarHtml(fotoDoAluno(s), s.foto)}
        <span class="student-chip-name">${escapeHtml(s.nome.split(" ")[0])}</span>
        <span class="student-chip-turma">· ${escapeHtml(s.turma)}</span>
      </button>`).join("") + `</div>`;
  }

  let body = "";
  if(state.familiaTab === "calendario") body = calendarioAlunoView(student, "responsavel");
  else if(state.familiaTab === "notas") body = notasView(student);
  else if(state.familiaTab === "aval") body = avaliacoesAlunoView(student, "responsavel");
  else if(state.familiaTab === "presenca") body = presencaView(student);
  else if(state.familiaTab === "certificados") body = certificadosView(student, true);
  else if(state.familiaTab === "financeiro") body = financeiroFamiliaView(student);
  else if(state.familiaTab === "contratos") body = contratosFamiliaView(student);
  else if(state.familiaTab === "comunicados") body = comunicadosView(student);
  else if(state.familiaTab === "ficha") body = alunoFichaView(student, "responsavel");
  else if(state.familiaTab === "suporte") body = suporte.view();

  return shell({
    navItems, active: state.familiaTab,
    headerSub: "RESPONSÁVEL", headerTitle: greeting(state.perfil?.nome || "Responsável"),
    headerFoto: headerFotoHtml(FOTO_PADRAO.responsavel, state.perfil?.nome || "Responsável"),
    bodyHtml: switcher + contratosAvisoFamilia() + solicitacoes.avisoFamilia("responsavel", solicitacaoEscolasDaFamilia(), state.familiaTab) + classStatusCard(student, true) + body,
    navAction: "set-familia-tab",
  }) + avisosPopupHtml() + contratoVisualizadorModal() + contratoGuiaModal();
}

function notasView(student){
  const cache = state.boletim.cache[student.id] || { registros: [], carregando: false, erro: "" };

  if(cache.erro){
    return `
      <h2 class="section-title">Boletim</h2>
      <p class="section-eyebrow">${escapeHtml(student.turma)}</p>
      <p class="teacher-error" style="color:var(--red,#C4544A);font-size:13px;">${escapeHtml(cache.erro)}</p>`;
  }
  if(cache.carregando && cache.registros.length === 0){
    return `
      <h2 class="section-title">Boletim</h2>
      <p class="section-eyebrow">${escapeHtml(student.turma)}</p>
      <p class="section-eyebrow">Carregando notas…</p>`;
  }

  const disciplinas = montarBoletim(cache.registros);
  const fmt = v => v === null ? "—" : v.toFixed(1);
  const corMedia = v => v === null ? "var(--slate)" : (v >= 7 ? "var(--green)" : "var(--red)");
  const pillMedia = v => v === null ? "" : (v >= 7 ? "pill-green" : "pill-red");
  const mediaGeral = mediaDeNotas(disciplinas.map(d => d.final).filter(v => v !== null));

  if(disciplinas.length === 0){
    return `
      <h2 class="section-title" style="display:inline-block;margin-right:12px;">Boletim</h2>
      <p class="section-eyebrow">${escapeHtml(student.turma)}</p>
      <div class="card flush"><div style="padding:20px;font-size:14px;color:var(--slate);">Nenhuma nota lançada ainda.</div></div>`;
  }

  const listaAtividades = atividades => atividades.length
    ? atividades.map(a => `
        <div class="row">
          <span style="font-size:13.5px;color:var(--ink);">${escapeHtml(a.atividadeNome || "")}</span>
          <span style="font-size:14px;font-weight:700;color:${corMedia(Number(a.nota))};">${fmt(Number(a.nota))}</span>
        </div>`).join("")
    : `<div class="row"><span style="font-size:13px;color:var(--slate);">Nenhuma atividade lançada ainda</span></div>`;

  const cards = disciplinas.map(d => `
    <div class="boletim-disciplina">
      <div class="boletim-disciplina-head">
        <h3>${escapeHtml(d.disciplina)}</h3>
        <span class="pill ${pillMedia(d.final)}">Média final ${fmt(d.final)}</span>
      </div>
      <div class="boletim-etapa">
        <div class="boletim-etapa-head"><strong>1º bimestre</strong><span style="color:${corMedia(d.media1)};font-weight:700;">${fmt(d.media1)}</span></div>
        <div class="card flush">${listaAtividades(d.atividades1)}</div>
      </div>
      <div class="boletim-etapa">
        <div class="boletim-etapa-head"><strong>2º bimestre</strong><span style="color:${corMedia(d.media2)};font-weight:700;">${fmt(d.media2)}</span></div>
        <div class="card flush">${listaAtividades(d.atividades2)}</div>
      </div>
    </div>`).join("");

  return `
    <h2 class="section-title" style="display:inline-block;margin-right:12px;">Boletim</h2>
    <span class="pill ${pillMedia(mediaGeral)}">Média geral ${fmt(mediaGeral)}</span>
    <p class="section-eyebrow">${escapeHtml(student.turma)}</p>
    ${cards}`;
}

/* ---------------- Certificados (lado do aluno/responsável) ----------------
   A Recreação não tem módulo pra certificar, então nem mostra a lista —
   só uma explicação curta. Responsável também ganha um jeito rápido de
   pedir o certificado direto pra secretaria pelo WhatsApp. */
function certificadosView(student, ehResponsavel){
  if(ehTurmaDeRecreacao(student.turma)){
    return `
      <h2 class="section-title">Certificados</h2>
      <p class="section-eyebrow">${escapeHtml(student.turma)}</p>
      <div class="card flush"><div style="padding:20px;font-size:14px;color:var(--slate);">A Recreação não tem módulos, então não emite certificado por aqui.</div></div>`;
  }

  const cache = state.certificados.cache[student.id] || { registros: [], carregando: false, erro: "" };

  if(cache.erro){
    return `
      <h2 class="section-title">Certificados</h2>
      <p class="section-eyebrow">${escapeHtml(student.turma)}</p>
      <p class="teacher-error" style="color:var(--red,#C4544A);font-size:13px;">${escapeHtml(cache.erro)}</p>`;
  }
  if(cache.carregando && cache.registros.length === 0){
    return `
      <h2 class="section-title">Certificados</h2>
      <p class="section-eyebrow">${escapeHtml(student.turma)}</p>
      <p class="section-eyebrow">Carregando certificados…</p>`;
  }

  const linhas = cache.registros.length
    ? cache.registros.map(c => `
      <div class="row">
        <div>
          <strong style="display:block;font-size:14px;color:var(--ink);">${escapeHtml(c.livro || c.modulo || "")}${c.ano ? ` · ${escapeHtml(String(c.ano))}` : ""}</strong>
          <span style="font-size:12px;color:var(--slate);">${c.turmaNome ? `${escapeHtml(c.turmaNome)} · ` : ""}Anexado em ${escapeHtml((c.atualizadoEm || "").slice(0, 10))}</span>
        </div>
        <a class="attendance-btn" style="text-decoration:none;" href="${escapeHtml(c.link)}" target="_blank" rel="noopener">${ICONS.award} Ver certificado</a>
      </div>`).join("")
    : `<div style="padding:20px;font-size:14px;color:var(--slate);">Nenhum certificado anexado ainda.</div>`;

  const blocoSolicitar = ehResponsavel ? `
    <div class="teacher-panel" style="margin-top:16px;">
      <h3>Não achou o certificado?</h3>
      <p class="section-eyebrow">Peça direto pra secretaria da unidade do(a) ${escapeHtml(primeiroNome(student.nome))}, pelo WhatsApp.</p>
      ${SECRETARIA_WHATSAPP.map(escola => `
        <a class="secretaria-option" style="text-decoration:none;margin-top:8px;" href="${whatsappLinkComTexto(escola.numero, MENSAGEM_CERTIFICADO.solicitar(student.nome, student.turma))}" target="_blank" rel="noopener">
          <span class="secretaria-option-icon secretaria-option-icon-foto">${avatarHtml(escola.foto, "?")}</span>
          <span>
            <span class="secretaria-option-name">${escapeHtml(escola.nome)}</span>
            <span class="secretaria-option-desc">Solicitar pelo WhatsApp</span>
          </span>
          ${ICONS.chevronRight}
        </a>`).join("")}
    </div>` : "";

  return `
    <h2 class="section-title">Certificados</h2>
    <p class="section-eyebrow">${escapeHtml(student.turma)}</p>
    <div class="card flush">${linhas}</div>
    ${blocoSolicitar}`;
}

function presencaView(student){
  const rows = student.presenca.registros.map(r => `
    <div class="row">
      <span style="font-size:14px;color:var(--ink);">${escapeHtml(r.data)}</span>
      ${r.status==="presente"
        ? `<span class="pill pill-green">${ICONS.check} Presente</span>`
        : `<span class="pill pill-red">${ICONS.warn} Falta</span>`}
    </div>`).join("") || `<div style="padding:20px;font-size:14px;color:var(--slate);">Nenhum registro de presença ainda.</div>`;
  return `
    <h2 class="section-title">Presença</h2>
    <p class="section-eyebrow">Ano letivo</p>
    <div class="grid-cards" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr));">
      <div class="card">
        <div style="font-size:13px;color:var(--slate);margin-bottom:6px;">Frequência</div>
        <div style="font-family:var(--font-display);font-size:30px;color:var(--ink);">${student.presenca.percentual}%</div>
      </div>
      <div class="card">
        <div style="font-size:13px;color:var(--slate);margin-bottom:6px;">Faltas no mês</div>
        <div style="font-family:var(--font-display);font-size:30px;color:var(--ink);">${student.presenca.faltasMes}</div>
      </div>
    </div>
    <div class="card flush">${rows}</div>`;
}

function financeiroFamiliaView(student){
  const resumo = resumoFinanceiroAluno(student.financeiro);
  const hist = resumo.historico.filter(cobrancaDisponivelParaFamilia).map(m => `
    <div class="row" style="font-size:14px;flex-direction:column;align-items:stretch;gap:4px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <span style="color:var(--ink);font-weight:600;">${escapeHtml(competenciaLabel(m.competencia))}</span>
        <span style="color:var(--slate);">${escapeHtml(formatarMoeda(m.valor))} · vence ${escapeHtml(formatarDataBr(m.vencimento))} · ${escapeHtml(formaPagamentoLabel(m.formaPagamento))}</span>
      </div>
      ${anexosMensalidadeHtml(m, { qr: true })}
    </div>`).join("") || `<div style="padding:20px;font-size:14px;color:var(--slate);">Nenhum boleto disponível.</div>`;
  return `
    <h2 class="section-title">Financeiro</h2>
    <p class="section-eyebrow">Boletos e mensalidades da matrícula, mês a mês</p>
    ${resumo.historico.some(cobrancaDisponivelParaFamilia) ? avisoComprovanteHtml(student) : ""}
    <div class="card flush">${hist}</div>`;
}

function comunicadosView(student){
  const items = student.comunicados.map(c => `
    <div class="card" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <div>
        <div style="font-size:15px;font-weight:600;color:var(--ink);">${escapeHtml(c.titulo)}</div>
        <div style="font-size:13px;color:var(--slate);margin-top:3px;">${escapeHtml(c.data)}</div>
      </div>
      ${c.urgente ? `<span class="pill pill-red">Importante</span>` : ""}
    </div>`).join("") || `<div style="padding:20px;font-size:14px;color:var(--slate);">Nenhum comunicado no momento.</div>`;
  return `
    <h2 class="section-title">Comunicados</h2>
    <p class="section-eyebrow">Avisos da turma e da escola</p>
    ${solicitacoes.listaFamilia(solicitacaoPerfilAtual(), solicitacaoEscolasDaFamilia())}
    <div>${items}</div>`;
}

/* ================================================================== */
/* Calendário (aluno / responsável / professor)                         */
/* ================================================================== */
/* A parte visual e as regras de cores estão em calendario.js. Aqui ficam
   só o estado, a leitura/gravação no Firestore e a ligação com as telas. */
function calNovoEstado(){
  const hoje = new Date();
  return {
    ano: hoje.getFullYear(),
    mes: hoje.getMonth(),        // 0–11
    diaAberto: null,             // "AAAA-MM-DD" do pop-up aberto
    cache: {},                   // { [alunoId]: { presencas, eventos, carregando, erro, carregadoEm } }
    prof: { eventos: [], carregando: false, erro: "", carregadoEm: 0 },
    inst: { cache: {} },         // { [escolaId]: { eventos, carregando, erro, carregadoEm } } — calendário da secretaria
    form: null,                  // formulário de novo aviso (professor) — null = fechado
    formInst: null,               // formulário de novo item (secretaria) — null = fechado
    seed: null,                   // { itens, enviando, erro } — modal "Importar calendário da SEED"
    excluirConfirmId: null,      // aviso esperando o 2º toque de "Confirmar exclusão"
    excluindoId: null,
  };
}

const CALENDARIO_ATUALIZA_APOS_MS = 60 * 1000;   // reabrir a aba dentro de 1 min não busca de novo

function mensagemErroCalendario(err){
  console.error("Erro no calendário:", err?.code, err);
  const codigo = err?.code ? ` (${err.code})` : "";
  if(err?.code === "permission-denied"){
    return `O servidor não liberou a leitura do calendário${codigo}. Avise o suporte técnico.`;
  }
  if(err?.code === "failed-precondition"){
    return `O Firestore pediu um índice para montar o calendário${codigo}. Avise o suporte técnico (o link para criar aparece no console do navegador, F12).`;
  }
  return `Não foi possível carregar o calendário agora${codigo}. Tente de novo.`;
}

/* Aluno atualmente na tela do calendário (o próprio aluno, ou o filho
   escolhido no seletor da família). */
function calAlunoAtual(){
  if(state.screen === "aluno") return state.data.aluno;
  if(state.screen === "familia"){
    return state.data.familiaAlunos.find(s => s.id === state.familiaStudentId) || state.data.familiaAlunos[0] || null;
  }
  return null;
}

/* ---------------- POP-UP DE AVISOS NOVOS (aluno e responsável) ----------------
   Ao entrar (e quando a agenda de um filho termina de carregar), junta os avisos
   que ainda não foram vistos e valem de hoje em diante: avisos/lembretes do
   professor e itens da secretaria. Os ids já vistos ficam guardados no
   navegador (por usuário), então o mesmo aviso não aparece de novo. */
const AVISOS_VISTOS_MAX = 300;

function avisosVistosChave(){
  return `educa:avisos-vistos:${state.authUser?.uid || "anon"}`;
}

function lerAvisosVistos(){
  let guardados = [];
  try {
    const bruto = localStorage.getItem(avisosVistosChave());
    const lista = bruto ? JSON.parse(bruto) : [];
    if(Array.isArray(lista)) guardados = lista;
  } catch(_e){ /* sem armazenamento: vale só a sessão */ }
  return new Set([...guardados, ...(state.avisosPopup.vistos || [])]);
}

function gravarAvisosVistos(ids){
  const todos = [...new Set([...lerAvisosVistos(), ...ids])];
  state.avisosPopup.vistos = todos;
  try {
    localStorage.setItem(avisosVistosChave(), JSON.stringify(todos.slice(-AVISOS_VISTOS_MAX)));
  } catch(_e){ /* sem armazenamento: segue só com a memória da sessão */ }
}

function avisosNovosParaMostrar(){
  const ehFamilia = state.screen === "familia";
  const alunos = ehFamilia ? (state.data.familiaAlunos || []) : (state.data.aluno ? [state.data.aluno] : []);
  const papel = ehFamilia ? "responsavel" : "aluno";
  const vistos = lerAvisosVistos();
  const hoje = hojeISO();
  const porId = new Map();

  alunos.forEach(al => {
    const eventos = state.cal.cache[al.id]?.eventos || [];
    eventos.forEach(e => {
      if(!e.id || vistos.has(e.id) || porId.has(e.id)) return;
      if(!/^\d{4}-\d{2}-\d{2}$/.test(e.data || "") || e.data < hoje) return;
      if(e.escopo !== "escola"){
        if(papel === "aluno" && e.paraQuem === "responsaveis") return;
        if(papel === "responsavel" && e.paraQuem === "alunos") return;
      }
      porId.set(e.id, { ...e, _aluno: ehFamilia && alunos.length > 1 ? String(al.nome || "").split(" ")[0] : "" });
    });
  });

  // Cobranças novas (só responsável): já disponíveis (dia 01 do mês) e ainda não vistas.
  if(ehFamilia){
    alunos.forEach(al => {
      cobrancasDisponiveisDoAluno(al).forEach(m => {
        const id = `cob:${al.id}:${m.id}`;
        if(vistos.has(id) || porId.has(id)) return;
        if(m.vencimento && m.vencimento < hoje) return;   // já venceu: não é "novidade"
        porId.set(id, {
          id, escopo: "cobranca", data: m.vencimento || "", competencia: m.competencia,
          valor: m.valor, formaPagamento: m.formaPagamento, criadoEm: m.criadoEm || "",
          _aluno: alunos.length > 1 ? String(al.nome || "").split(" ")[0] : "",
        });
      });
    });
  }

  return [...porId.values()].sort((a, b) =>
    (a.escopo === "cobranca" ? 0 : 1) - (b.escopo === "cobranca" ? 0 : 1) ||
    String(a.data).localeCompare(String(b.data)) || String(a.criadoEm || "").localeCompare(String(b.criadoEm || "")));
}

function verificarAvisosNovos(){
  if(state.screen !== "aluno" && state.screen !== "familia") return;
  if(state.avisosPopup.aberto) return;
  const itens = avisosNovosParaMostrar();
  if(itens.length === 0) return;
  state.avisosPopup.itens = itens;
  state.avisosPopup.aberto = true;
}

function avisosPopupHtml(){
  const p = state.avisosPopup;
  if(!p.aberto || !p.itens.length) return "";
  const cards = p.itens.map(e => {
    if(e.escopo === "cobranca"){
      return `
      <div class="avisos-popup-item">
        <div class="avisos-popup-topo"><span class="pill pill-gold">Financeiro</span><strong>Cobrança nova disponível — ${escapeHtml(competenciaLabel(e.competencia))}</strong></div>
        <p class="avisos-popup-desc">${escapeHtml(formatarMoeda(e.valor))} · vence ${escapeHtml(formatarDataBr(e.data))} · ${escapeHtml(formaPagamentoLabel(e.formaPagamento))}</p>
        <div class="avisos-popup-meta">Veja o boleto na aba Financeiro${e._aluno ? ` · ${escapeHtml(e._aluno)}` : ""}</div>
      </div>`;
    }
    let pill, meta;
    if(e.escopo === "escola"){
      const info = TIPOS_INSTITUICAO[e.tipo] || TIPOS_INSTITUICAO.outro;
      pill = `<span class="pill cal-pill-inst-${info.classe}">${escapeHtml(info.rotulo)}</span>`;
      meta = "Secretaria";
    } else {
      pill = e.tipo === "lembrete"
        ? `<span class="pill cal-pill-lembrete">Lembrete</span>`
        : `<span class="pill pill-gold">Aviso</span>`;
      meta = `Por ${escapeHtml(e.professorNome || "Professor(a)")}${e.disciplina ? ` · ${escapeHtml(e.disciplina)}` : ""}`;
    }
    return `
      <div class="avisos-popup-item">
        <div class="avisos-popup-data">${escapeHtml(dataExtenso(e.data))}</div>
        <div class="avisos-popup-topo">${pill}<strong>${escapeHtml(e.titulo || "Aviso")}</strong></div>
        ${e.descricao ? `<p class="avisos-popup-desc">${escapeHtml(e.descricao)}</p>` : ""}
        <div class="avisos-popup-meta">${meta}${e._aluno ? ` · ${escapeHtml(e._aluno)}` : ""}</div>
      </div>`;
  }).join("");
  const n = p.itens.length;
  return `
    <div class="aluno-modal-backdrop" data-action="avisos-popup-fechar">
      <div class="aluno-modal avisos-popup" role="dialog" aria-modal="true" aria-label="Avisos novos" data-action="noop">
        <div class="aluno-modal-head">
          <div>
            <h2>${n === 1 ? "Você tem 1 aviso novo" : `Você tem ${n} avisos novos`}</h2>
            <p class="section-eyebrow" style="margin:2px 0 0;">${p.itens.every(e => e.escopo === "cobranca") ? "Financeiro" : "Da escola, dos professores e do financeiro"}</p>
          </div>
          <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="avisos-popup-fechar" aria-label="Fechar">${ICONS.close}</button>
        </div>
        <div class="avisos-popup-lista">${cards}</div>
        <button type="button" class="teacher-primary-btn avisos-popup-ok" data-action="avisos-popup-fechar">Entendi</button>
      </div>
    </div>`;
}

/* Busca presenças (copiadas da chamada) e avisos que valem pra esse aluno.
   As duas consultas filtram por escolaId (as regras do Firestore precisam
   disso pra liberar a leitura) e pela chave do aluno. */
async function carregarCalendarioDoAluno(student, forcar = false){
  if(!student) return;
  const cal = state.cal;   // guarda a referência: se a pessoa sair no meio, o resultado cai no estado antigo
  const cache = cal.cache[student.id] || (cal.cache[student.id] = { presencas: [], eventos: [], carregando: false, erro: "", carregadoEm: 0 });
  if(cache.carregando) return;
  if(!forcar && cache.carregadoEm && Date.now() - cache.carregadoEm < CALENDARIO_ATUALIZA_APOS_MS) return;

  cache.carregando = true;
  cache.erro = "";
  render();
  try {
    const chave = chaveAluno(student.escolaId, student.nome);
    const [presSnap, evSnap] = await Promise.all([
      getDocs(query(collection(db, "presencasAluno"), where("escolaId", "==", student.escolaId), where("alunoKey", "==", chave))),
      getDocs(query(collection(db, "eventosCalendario"), where("escolaId", "==", student.escolaId), where("destinatarios", "array-contains", chave))),
    ]);
    cache.presencas = presSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    cache.eventos = evSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    cache.carregadoEm = Date.now();
  } catch(err){
    cache.erro = mensagemErroCalendario(err);
  } finally {
    cache.carregando = false;
    verificarAvisosNovos();
    render();
  }
}

/* Média simples de uma lista de notas, ignorando o que não for número.
   Devolve null (em vez de 0) quando não há nenhuma nota — assim dá pra
   distinguir "tirou zero" de "ainda não tem nota lançada". */
function mediaDeNotas(valores){
  const nums = (valores || []).map(Number).filter(n => !isNaN(n));
  if(!nums.length) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

/* Agrupa os registros de "notasAluno" por disciplina e bimestre, e já
   calcula a média de cada etapa e a média final (só quando as duas
   etapas têm nota). Uma função pura, sem tocar no state — assim
   notasView() e o resumo do professor podem reaproveitar a mesma conta. */
function montarBoletim(registros){
  const porDisciplina = {};
  (registros || []).forEach(r => {
    const disciplina = r.disciplina || "Sem disciplina";
    if(!porDisciplina[disciplina]) porDisciplina[disciplina] = { 1: [], 2: [] };
    const bimestre = Number(r.bimestre) === 2 ? 2 : 1;
    porDisciplina[disciplina][bimestre].push(r);
  });
  return Object.keys(porDisciplina).sort().map(disciplina => {
    const etapas = porDisciplina[disciplina];
    const atividades1 = etapas[1].sort((a, b) => (a.data || "").localeCompare(b.data || ""));
    const atividades2 = etapas[2].sort((a, b) => (a.data || "").localeCompare(b.data || ""));
    const media1 = mediaDeNotas(atividades1.map(a => a.nota));
    const media2 = mediaDeNotas(atividades2.map(a => a.nota));
    const final = (media1 !== null && media2 !== null) ? (media1 + media2) / 2 : null;
    return { disciplina, atividades1, atividades2, media1, media2, final };
  });
}

/* Busca as notas (copiadas de "atividades" em "notasAluno") do aluno,
   pra montar o boletim. Mesmo padrão de carregarCalendarioDoAluno: cache
   por alunoId, com uma leitura só que filtra por escolaId + alunoKey. */
async function carregarBoletimDoAluno(student, forcar = false){
  if(!student) return;
  const cache = state.boletim.cache[student.id] || (state.boletim.cache[student.id] = { registros: [], carregando: false, erro: "", carregadoEm: 0 });
  if(cache.carregando) return;
  if(!forcar && cache.carregadoEm && Date.now() - cache.carregadoEm < CALENDARIO_ATUALIZA_APOS_MS) return;

  cache.carregando = true;
  cache.erro = "";
  render();
  try {
    const chave = chaveAluno(student.escolaId, student.nome);
    const snap = await getDocs(query(collection(db, "notasAluno"), where("escolaId", "==", student.escolaId), where("alunoKey", "==", chave)));
    cache.registros = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    cache.carregadoEm = Date.now();
  } catch(err){
    cache.erro = mensagemErroCalendario(err);
  } finally {
    cache.carregando = false;
    render();
  }
}

/* ---------------- Certificados ----------------
   Um documento por aluno por módulo (coleção "certificadosAluno"), no
   mesmo padrão de "notasAluno"/"presencasAluno": id determinístico (pra
   reanexar o mesmo módulo do mesmo aluno atualizar em vez de duplicar) e
   alunoKey pra quem lê do lado do aluno/responsável. */
function certificadoDocId(turmaId, livro, ano, alunoNome){
  return `${turmaId}_${slugNome(livro, "livro")}_${ano}_${slugNome(alunoNome, "aluno")}`;
}

/* Anos que a escola pode escolher ao registrar um certificado: de 2020 até
   o ano que vem (a escola também lança certificados antigos). */
function anosParaCertificado(){
  const fim = new Date().getFullYear() + 1;
  const anos = [];
  for(let a = fim; a >= 2020; a--) anos.push(a);
  return anos;
}

/* Todos os certificados já anexados pra uma turma (usado do lado de quem
   anexa — secretaria/professor). Uma leitura só, filtrando por turmaId;
   agrupar por aluno é feito na hora de montar a tela. */
async function carregarCertificadosDaTurma(turma, forcar = false){
  if(!turma) return;
  if(!forcar && state.certLista !== null && state.certListaTurmaId === turma.id) return;
  state.certCarregando = true;
  state.certErro = "";
  render();
  try {
    // Filtra por escolaId também: as regras do Firestore só liberam a consulta
    // quando provam que todos os resultados são da escola de quem está logado
    // (mesmo padrão das outras coleções — ver carregarTurmasDoProfessorGestao).
    const snap = await getDocs(query(collection(db, "certificadosAluno"), where("escolaId", "==", turma.escolaId), where("turmaId", "==", turma.id)));
    state.certLista = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    state.certListaTurmaId = turma.id;
  } catch(err){
    console.error("Erro ao carregar certificados da turma:", err?.code, err);
    state.certLista = [];
    state.certListaTurmaId = turma.id;
    state.certErro = `Não foi possível carregar os certificados desta turma${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
  } finally {
    state.certCarregando = false;
    render();
  }
}

/* Salva (ou corrige, se já existir o mesmo módulo pra esse aluno nessa
   turma) o link do certificado. Quem chama (secretaria ou professor) já
   está identificado por state.authUser/state.perfil. */
async function salvarCertificado(turma, alunoNome, livro, ano, link){
  const id = certificadoDocId(turma.id, livro, ano, alunoNome);
  const agora = new Date().toISOString();
  const dados = {
    alunoKey: chaveAluno(turma.escolaId, alunoNome),
    alunoNome,
    escolaId: turma.escolaId,
    turmaId: turma.id,
    turmaNome: turma.nome || "",
    disciplina: turma.disciplina || "",
    livro,
    ano: Number(ano),
    modulo: livro,
    link,
    anexadoPorId: state.authUser ? state.authUser.uid : "",
    anexadoPorNome: (state.perfil && state.perfil.nome) || state.data.professorNome || "",
    atualizadoEm: agora,
  };
  await setDoc(doc(db, "certificadosAluno", id), dados);
  return { id, ...dados };
}

async function excluirCertificado(id){
  await deleteDoc(doc(db, "certificadosAluno", id));
}

/* Lado do aluno/responsável — mesmo padrão de carregarBoletimDoAluno:
   cache por alunoId, uma leitura só filtrando por escolaId + alunoKey. */
async function carregarCertificadosDoAluno(student, forcar = false){
  if(!student) return;
  const cache = state.certificados.cache[student.id] || (state.certificados.cache[student.id] = { registros: [], carregando: false, erro: "", carregadoEm: 0 });
  if(cache.carregando) return;
  if(!forcar && cache.carregadoEm && Date.now() - cache.carregadoEm < CALENDARIO_ATUALIZA_APOS_MS) return;

  cache.carregando = true;
  cache.erro = "";
  render();
  try {
    const chave = chaveAluno(student.escolaId, student.nome);
    const snap = await getDocs(query(collection(db, "certificadosAluno"), where("escolaId", "==", student.escolaId), where("alunoKey", "==", chave)));
    cache.registros = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (Number(b.ano) || 0) - (Number(a.ano) || 0) || (a.livro || a.modulo || "").localeCompare(b.livro || b.modulo || ""));
    cache.carregadoEm = Date.now();
  } catch(err){
    cache.erro = mensagemErroCalendario(err);
  } finally {
    cache.carregando = false;
    render();
  }
}

/* Avisos e lembretes que o professor logado criou. */
async function carregarEventosDoProfessor(forcar = false){
  const cal = state.cal;
  const prof = cal.prof;
  if(prof.carregando) return;
  if(!forcar && prof.carregadoEm && Date.now() - prof.carregadoEm < CALENDARIO_ATUALIZA_APOS_MS) return;

  prof.carregando = true;
  prof.erro = "";
  render();
  try {
    // Duas leituras: os avisos/lembretes que o próprio professor criou, e
    // os itens da secretaria (sem aula, prova...) marcados pra ele. São
    // independentes: se uma for recusada pelo servidor, a outra ainda
    // aparece, e o aviso diz qual das duas falhou.
    const [proprios, daSecretaria] = await Promise.allSettled([
      getDocs(query(collection(db, "eventosCalendario"), where("professorId", "==", state.authUser.uid))),
      getDocs(query(collection(db, "eventosCalendario"), where("destinatariosProfessores", "array-contains", state.authUser.uid))),
    ]);
    const porId = new Map();
    if(proprios.status === "fulfilled") proprios.value.docs.forEach(d => porId.set(d.id, { id: d.id, ...d.data() }));
    if(daSecretaria.status === "fulfilled") daSecretaria.value.docs.forEach(d => porId.set(d.id, { id: d.id, ...d.data() }));
    prof.eventos = [...porId.values()];

    if(proprios.status === "rejected" && daSecretaria.status === "rejected"){
      throw proprios.reason;
    }
    if(proprios.status === "rejected"){
      prof.erro = mensagemErroCalendario(proprios.reason).replace("a leitura do calendário", "a leitura dos seus avisos e lembretes");
    } else if(daSecretaria.status === "rejected"){
      prof.erro = mensagemErroCalendario(daSecretaria.reason).replace("a leitura do calendário", "a leitura dos itens da secretaria (sem aula, provas, avisos da escola)");
    }
    prof.carregadoEm = Date.now();
  } catch(err){
    prof.erro = mensagemErroCalendario(err);
  } finally {
    prof.carregando = false;
    render();
  }
}

/* Dias de vencimento das cobranças (só pro responsável — o aluno não tem
   a aba Financeiro). Entram no calendário quando a cobrança já está
   disponível pra família (dia 01 do mês de referência). */
function vencimentosParaCalendario(student, papel){
  if(papel !== "responsavel") return [];
  return cobrancasDisponiveisDoAluno(student)
    .filter(m => /^\d{4}-\d{2}-\d{2}$/.test(m.vencimento || ""))
    .map(m => ({
      id: `venc:${student.id}:${m.id}`,
      data: m.vencimento,
      titulo: `Vencimento — ${competenciaLabel(m.competencia)}`,
      valor: formatarMoeda(m.valor),
      forma: formaPagamentoLabel(m.formaPagamento),
      aluno: (state.data.familiaAlunos || []).length > 1 ? student.nome : "",
    }));
}

function calendarioAlunoView(student, papel){
  const cal = state.cal;
  const dados = cal.cache[student.id] || { presencas: [], eventos: [], carregando: false, erro: "" };
  return calendarioHtml({
    papel,
    ano: cal.ano, mes: cal.mes,
    dias: montarDias({ presencas: dados.presencas, eventos: [...dados.eventos, ...dev.eventosCalendario()], vencimentos: vencimentosParaCalendario(student, papel), papel }),
    hoje: hojeISO(),
    carregando: dados.carregando,
    erro: dados.erro,
    diaAberto: cal.diaAberto,
    podeCriar: false,
  });
}

function calendarioProfessorView(){
  const cal = state.cal;
  return calendarioHtml({
    papel: "professor",
    ano: cal.ano, mes: cal.mes,
    dias: montarDias({ eventos: [...cal.prof.eventos, ...dev.eventosCalendario()], papel: "professor" }),
    hoje: hojeISO(),
    carregando: cal.prof.carregando,
    erro: cal.prof.erro,
    diaAberto: cal.diaAberto,
    podeCriar: true,
    excluirConfirmId: cal.excluirConfirmId,
    excluindoId: cal.excluindoId,
  }) + eventoFormModalHtml({ form: cal.form, turmas: state.data.professorTurmas });
}

/* Chave de cada aluno atualmente matriculado na escola — usada como
   "destinatarios" nos itens do calendário da secretaria, pro aluno e o
   responsável dele já enxergarem no calendário deles (mesma consulta que
   já existe em carregarCalendarioDoAluno). Alunos matriculados DEPOIS de
   um item já salvo não entram nele automaticamente — mesma limitação que
   já existe hoje pros avisos de turma do professor. */
function destinatariosDaEscola(escolaId, cursos){
  const alunos = (state.instAlunos || []).filter(a => a.escolaId === escolaId && a.situacao !== "cancelado");
  // cursos ausente/null = comportamento antigo, vale pra escola inteira.
  if(!Array.isArray(cursos)){
    return [...new Set(alunos.map(a => chaveAluno(a.escolaId, a.nome)))];
  }
  // Só entra quem está em pelo menos uma turma (desta escola) de um dos
  // cursos escolhidos — turmasDoAluno já filtra por state.instTurmas,
  // que só tem turmas da escola selecionada.
  return [...new Set(
    alunos
      .filter(a => turmasDoAluno(a.nome).some(t => disciplinaCasaComCursos(t.disciplina, cursos)))
      .map(a => chaveAluno(a.escolaId, a.nome))
  )];
}

/* uid de cada professor atualmente cadastrado na escola — usado pra
   professores também enxergarem os itens da secretaria no calendário
   deles (precisa de uma leitura correspondente no lado do professor).
   cursos ausente/null = todo mundo; array = só quem dá aula em algum dos
   cursos escolhidos (campo "disciplinas" do cadastro do professor). */
function destinatariosProfessoresDaEscola(cursos){
  const professores = state.gestaoProfessores || [];
  if(!Array.isArray(cursos)) return professores.map(p => p.id).filter(Boolean);
  return professores
    .filter(p => (p.disciplinas || []).some(d => disciplinaCasaComCursos(d, cursos)))
    .map(p => p.id)
    .filter(Boolean);
}

/* Itens do calendário lançados pela SECRETARIA (sem aula, prova, atividade
   diferente…) pra toda a escola. Ao contrário do calendário do professor,
   aqui a leitura é direta por escolaId — a mesma unidade que a instituição
   já lê integralmente em outras abas (turmas, alunos, professores). */
async function carregarEventosDaInstituicao(escolaId, forcar = false){
  if(!escolaId) return;
  const cal = state.cal;
  const cache = cal.inst.cache[escolaId] || (cal.inst.cache[escolaId] = { eventos: [], carregando: false, erro: "", carregadoEm: 0 });
  if(cache.carregando) return;
  if(!forcar && cache.carregadoEm && Date.now() - cache.carregadoEm < CALENDARIO_ATUALIZA_APOS_MS) return;

  cache.carregando = true;
  cache.erro = "";
  render();
  try {
    const snaps = await getDocs(query(collection(db, "eventosCalendario"), where("escolaId", "==", escolaId), where("escopo", "==", "escola")));
    cache.eventos = snaps.docs.map(d => ({ id: d.id, ...d.data() }));
    cache.carregadoEm = Date.now();
  } catch(err){
    cache.erro = mensagemErroCalendario(err);
  } finally {
    cache.carregando = false;
    render();
  }
}

function calendarioInstituicaoView(school){
  const escolaId = state.escolaSelecionadaId;
  const cal = state.cal;
  const cache = cal.inst.cache[escolaId] || { eventos: [], carregando: false, erro: "" };
  const cursos = cursosDaEscola(school?.nome || "");
  return calendarioHtml({
    papel: "instituicao",
    ano: cal.ano, mes: cal.mes,
    dias: montarDias({ eventos: [...cache.eventos, ...dev.eventosCalendario()], papel: "instituicao" }),
    hoje: hojeISO(),
    carregando: cache.carregando,
    erro: cache.erro,
    diaAberto: cal.diaAberto,
    podeCriar: true,
    excluirConfirmId: cal.excluirConfirmId,
    excluindoId: cal.excluindoId,
  }) + `
    <div style="margin-top:14px;">
      <button type="button" class="attendance-btn" data-action="calseed-abrir">Importar calendário da SEED</button>
    </div>` + eventoInstituicaoFormModalHtml({ form: cal.formInst, cursos }) + importarSeedModalHtml({ form: cal.seed, cursos });
}

/* Chamada salva -> grava também uma cópia por aluno em "presencasAluno".
   É essa cópia que o aluno e o responsável leem (a chamada em
   "registrosAula" tem TODOS os alunos da turma juntos, não dá pra abrir
   pra eles). O id é fixo (turma + dia + aluno), então salvar de novo a
   chamada do mesmo dia só sobrescreve. */
async function sincronizarCalendarioDaChamada(turma, presencas, observacoesAlunos, disciplina, extra = {}){
  const data = extra.data || dataDeHojeISO();
  const nomes = extra.nomes || turma.alunos || [];
  const agora = new Date().toISOString();
  for(let i = 0; i < nomes.length; i += 400){   // um lote do Firestore aceita até 500 gravações
    const lote = writeBatch(db);
    nomes.slice(i, i + 400).forEach((nome, j) => {
      lote.set(doc(db, "presencasAluno", `${turma.id}_${data}_${slugNome(nome, `aluno${i + j}`)}`), {
        alunoKey: chaveAluno(turma.escolaId, nome),
        alunoNome: nome,
        escolaId: turma.escolaId,
        turmaId: turma.id,
        turmaNome: turma.nome || "",
        disciplina: disciplina || turma.disciplina || "",
        data,
        status: presencas[nome] || "presente",
        observacao: String(observacoesAlunos[nome] || "").trim(),
        professorId: extra.professorId || state.authUser.uid,
        professorNome: extra.professorNome !== undefined ? extra.professorNome : (state.data.professorNome || ""),
        atualizadoEm: agora,
      });
    });
    await lote.commit();
  }
}

/* ---------------- PROFESSOR ---------------- */
async function carregarRelatoriosProfessor(){
  const R = state.professorRelatorios;
  if(R.carregando) return;
  R.carregando = true; R.erro = ""; render();
  try {
    await horarios.preparar();
    const snap = await getDocs(query(collection(db, "registrosAula"), where("professorId", "==", state.authUser.uid)));
    R.registros = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(r => (state.data.professorTurmas || []).some(t => t.id === r.turmaId));
    R.carregado = true;
    R.pendenciasHistoricas = professorPendenciasHistoricas(R.registros);
  } catch(err){ R.erro = "Não foi possível carregar seus relatórios. Tente novamente."; }
  finally { R.carregando = false; render(); }
}

/* Aulas sem chamada do professor, de ontem para trás até CHAMADA_PENDENCIAS_INICIO
   (19/10/2026). Cada turma só conta a partir de inicioPendenciasDaTurma — se a turma
   foi transferida, as aulas de antes da transferência não são deste professor.
   vencida = passou do prazo de CHAMADA_PRAZO_DIAS (só a secretaria registra). */
function professorPendenciasHistoricas(registros){
  const hoje=dataDeHojeISO(), salvos=new Set((registros||[]).map(r=>`${r.turmaId}_${r.data}`)), itens=[];
  const turmas=state.data.professorTurmas||[];
  for(let n=1;n<=400;n++){
    const data=relSomarDias(hoje,-n);
    if(data<CHAMADA_PENDENCIAS_INICIO) break;
    const aulasUnicas=new Map((horarios.aulasDoDia(data)||[]).filter(a=>AULA_OK.includes(a.status)&&turmas.some(t=>t.id===a.turma.id)).map(a=>[a.turma.id,a]));
    [...aulasUnicas.values()]
      .filter(a=>!salvos.has(`${a.turma.id}_${data}`)&&contaComoPendencia(turmas.find(t=>t.id===a.turma.id)||a.turma,data))
      .forEach(a=>itens.push({data,turmaId:a.turma.id,turmaNome:a.turma.nome||"Turma",vencida:n>CHAMADA_PRAZO_DIAS}));
  }
  return itens.sort((a,b)=>b.data.localeCompare(a.data));
}

function professorRelatoriosView(){
  const R = state.professorRelatorios, hoje = dataDeHojeISO(), mes = R.mes || hoje.slice(0,7);
  const [ano, numeroMes] = mes.split("-").map(Number), primeiro = new Date(ano, numeroMes - 1, 1), diasMes = new Date(ano, numeroMes, 0).getDate();
  const offset = (primeiro.getDay() + 6) % 7, iso = d => `${mes}-${String(d).padStart(2,"0")}`;
  const regs = new Map(R.registros.map(r => [`${r.turmaId}_${r.data}`, r])), dias=[];
  const turmasProf=state.data.professorTurmas||[], turmaDe=a=>turmasProf.find(t=>t.id===a.turma.id)||a.turma;
  // aula sem chamada antes do início das pendências (19/10 ou da transferência da turma) não aparece
  const aulasDoDiaProf=data=>[...new Map((horarios.aulasDoDia(data)||[]).filter(a=>!['cancelada','semaula','saiu'].includes(a.status)&&turmasProf.some(t=>t.id===a.turma.id)&&(regs.has(`${a.turma.id}_${data}`)||data>hoje||contaComoPendencia(turmaDe(a),data))).map(a=>[a.turma.id,a])).values()];
  for(let d=1; d<=diasMes; d++){
    const data=iso(d), aulas=aulasDoDiaProf(data);
    const pendentes=aulas.filter(a=>!regs.has(`${a.turma.id}_${data}`)&&data<=hoje); if(aulas.length) dias.push({data,aulas,pendentes});
  }
  const registrosMes=R.registros.filter(r=>(r.data||"").startsWith(mes)).sort((a,b)=>b.data.localeCompare(a.data));
  // os avisos do topo usam TODAS as pendências (desde 19/10), não só as do mês aberto
  const todasPend=R.pendenciasHistoricas||[];
  const atrasos=todasPend.filter(x=>!x.vencida), vencidas=todasPend.filter(x=>x.vencida);
  const dataSelecionada=R.data||hoje;
  const semana=["Seg","Ter","Qua","Qui","Sex","Sáb","Dom"];
  const celulas=Array.from({length:offset},()=>`<span class="pr-cal-vazio"></span>`).concat(Array.from({length:diasMes},(_,i)=>{
    const d=i+1,data=iso(d),dia=dias.find(x=>x.data===data), vencido=!!dia?.pendentes.length&&diasDesdeAula(data,hoje)>CHAMADA_PRAZO_DIAS, status=!dia||data>hoje?"sem-aula":vencido?"vencido":dia.pendentes.length?"pendente":"ok";
    return `<button type="button" class="pr-cal-dia ${status} ${data===dataSelecionada?"selecionado":""}" title="${data>hoje&&dia?"Aula futura":dia?`${dia.aulas.length-dia.pendentes.length} chamada(s) feita(s) · ${dia.pendentes.length} pendente(s)`:"Sem aula"}" data-action="pr-dia" data-data="${data}">${d}</button>`;
  })).join("");
  const dataRef=R.data||hoje, dataBase=new Date(dataRef+"T00:00:00"), inicioSemana=new Date(dataBase), fimSemana=new Date(dataBase);
  inicioSemana.setDate(dataBase.getDate()-((dataBase.getDay()+6)%7)); fimSemana.setDate(inicioSemana.getDate()+6);
  const isoData=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  const datasPeriodo=[];
  if(R.periodo==="dia") datasPeriodo.push(dataRef);
  else if(R.periodo==="semana"){for(let d=new Date(inicioSemana);d<=fimSemana;d.setDate(d.getDate()+1))datasPeriodo.push(isoData(d));}
  else for(let d=1;d<=diasMes;d++)datasPeriodo.push(iso(d));
  const itensPeriodo=datasPeriodo.flatMap(data=>{
    const aulas=aulasDoDiaProf(data);
    const itens=aulas.map(a=>({data,turma:a.turma,registro:regs.get(`${a.turma.id}_${data}`)}));
    R.registros.filter(r=>r.data===data&&!itens.some(x=>x.turma.id===r.turmaId)).forEach(r=>itens.push({data,turma:{id:r.turmaId,nome:r.turmaNome,disciplina:r.disciplina},registro:r}));
    return itens;
  }).sort((a,b)=>a.data.localeCompare(b.data)||String(a.turma.nome).localeCompare(String(b.turma.nome),"pt-BR"));
  const temMaisAntiga=datasPeriodo.some(data=>data<CHAMADA_PENDENCIAS_INICIO);
  const grupos=new Map(); itensPeriodo.forEach(x=>{if(!grupos.has(x.data))grupos.set(x.data,[]);grupos.get(x.data).push(x);});
  const linhas=[...grupos].map(([data,itens])=>`<h4 class="pr-list-heading">${escapeHtml(formatarDataBr(data))}</h4>${itens.map(x=>{
    const foraPrazo=x.data<=hoje&&diasDesdeAula(x.data,hoje)>CHAMADA_PRAZO_DIAS, tid=escapeHtml(x.turma.id);
    const pedir=`<button type="button" class="attendance-btn" data-action="pr-pedir-ajuste" data-data="${x.data}" data-turma="${tid}" title="Passou de ${CHAMADA_PRAZO_DIAS} dias: a secretaria faz o ajuste">Solicitar ajuste</button>`;
    // até 30 dias: o professor registra e edita sozinho; depois disso, pede ajuste à secretaria/suporte
    const acao=x.registro
      ? (foraPrazo?`<span style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;"><span class="pr-status-ok">Chamada realizada</span>${pedir}</span>`:`<span style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;"><span class="pr-status-ok">Chamada realizada</span><button type="button" class="attendance-btn" data-action="pr-ir-data" data-data="${x.data}" data-turma="${tid}">Editar chamada</button></span>`)
      : x.data>hoje?`<span class="pr-aula-futura">Aula agendada</span>`
      : foraPrazo?`<span style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;"><span class="pr-prazo-vencido">Prazo encerrado</span>${pedir}</span>`
      : `<button class="attendance-btn" data-action="pr-ir-data" data-data="${x.data}" data-turma="${tid}">Chamada pendente · registrar</button>`;
    return `<div class="pr-rel-linha"><div><strong>${escapeHtml(x.turma.nome||"Turma")}</strong><small>${escapeHtml(x.turma.disciplina||"")}</small></div>${acao}</div>`;
  }).join("")}`).join("");
  const totalDevidas=itensPeriodo.filter(x=>x.data<=hoje).length, feitasPeriodo=itensPeriodo.filter(x=>x.registro&&x.data<=hoje).length, pendentesPeriodo=totalDevidas-feitasPeriodo, futurasPeriodo=itensPeriodo.length-totalDevidas;
  const resumoPeriodo=itensPeriodo.length?`<div class="pr-period-summary"><strong>${totalDevidas?`${feitasPeriodo} de ${totalDevidas} chamadas realizadas`:"Sem chamadas para registrar ainda"}</strong><span>${pendentesPeriodo?`${pendentesPeriodo} pendente(s) · selecione para registrar`:futurasPeriodo?`${futurasPeriodo} aula(s) futura(s)`:"Tudo em dia neste período"}</span></div>`:"";
  const tituloPeriodo=R.periodo==="dia"?formatarDataBr(dataRef):R.periodo==="semana"?`${formatarDataBr(isoData(inicioSemana))} a ${formatarDataBr(isoData(fimSemana))}`:primeiro.toLocaleDateString("pt-BR",{month:"long",year:"numeric"});
  return `<h2 class="section-title">Relatórios de chamadas</h2><p class="section-eyebrow">Acompanhe suas chamadas por semana ou mês e registre aulas pendentes.</p>
    <div class="pr-aviso ${vencidas.length?"pr-aviso-vencido":atrasos.length?"":"pr-aviso-ok"}"><strong>${vencidas.length?`${vencidas.length} chamada(s) com prazo vencido`:atrasos.length?`${atrasos.length} chamada(s) pendente(s)`:`Prazo: até ${CHAMADA_PRAZO_DIAS} dias após a aula para registrar ou editar.`}</strong><span>${vencidas.length?`Com mais de ${CHAMADA_PRAZO_DIAS} dias, toque em Solicitar ajuste: a secretaria registra. Até ${CHAMADA_PRAZO_DIAS} dias, você mesmo registra ou edita.${atrasos.length?` Você ainda tem ${atrasos.length} dentro do prazo.`:""}`:atrasos.length?`Pendências em laranja; registre dentro dos ${CHAMADA_PRAZO_DIAS} dias para não vencer.`:"Dentro desse prazo você também pode editar uma chamada já feita. Depois dele, use Solicitar ajuste."} Pendências contadas a partir de ${dataBr(CHAMADA_PENDENCIAS_INICIO)}.</span></div>
    <div class="pr-rel-grid"><section class="pr-cal-card"><div class="pr-cal-top"><button data-action="pr-mes" data-d="-1" aria-label="Mês anterior">‹</button><strong>${escapeHtml(primeiro.toLocaleDateString("pt-BR",{month:"long",year:"numeric"}))}</strong><button data-action="pr-mes" data-d="1" aria-label="Próximo mês">›</button></div><div class="pr-cal-grid">${semana.map(d=>`<b>${d}</b>`).join("")}${celulas}</div><div class="pr-cal-leg"><span>Verde: em dia</span><span>Laranja: pendente até ${CHAMADA_PRAZO_DIAS} dias</span><span>Vermelho: prazo vencido</span></div></section>
    <section class="pr-list-card"><div class="pr-list-top"><strong>Chamadas do período · ${escapeHtml(tituloPeriodo)}</strong><div class="pr-period-controls">${R.periodo!=="mes"?`<button data-action="pr-navegar" data-d="-1" aria-label="Período anterior">‹</button>`:""}<button data-action="pr-periodo" data-p="dia" class="${R.periodo==="dia"?"ativo":""}">Dia</button><button data-action="pr-periodo" data-p="semana" class="${R.periodo==="semana"?"ativo":""}">Semana</button><button data-action="pr-periodo" data-p="mes" class="${R.periodo==="mes"?"ativo":""}">Mês</button>${R.periodo!=="mes"?`<button data-action="pr-navegar" data-d="1" aria-label="Próximo período">›</button>`:""}</div></div>${resumoPeriodo}${R.carregando?"Carregando…":R.erro?`<p class="teacher-error">${escapeHtml(R.erro)}</p>`:linhas||`<p class="section-eyebrow">${temMaisAntiga?`Pendências só contam a partir de ${dataBr(CHAMADA_PENDENCIAS_INICIO)}. Para registrar uma chamada anterior, solicite à secretaria.`:"Nenhuma aula neste período."}</p>`}</section></div>`;
}

function professorTurmaAtual(){
  return state.data.professorTurmas.find(turma => turma.id === state.professorTurmaId);
}

function professorTurmaSelect(){
  const turmas = state.data.professorTurmas;
  if(turmas.length === 0) return `<div class="teacher-empty-state"><strong>Nenhuma turma vinculada a você ainda.</strong><span>Fale com a secretaria para vincular suas turmas.</span></div>`;
  return `<div class="teacher-class-list">${turmas.map(turma => `
    <button class="teacher-class-card ${turma.id === state.professorTurmaId ? "active" : ""}" data-action="set-professor-class" data-id="${turma.id}">
      <span>${escapeHtml(turma.horario)}</span><strong>${escapeHtml(turma.nome)}</strong><small>${escapeHtml(turma.escola)} · ${escapeHtml(turma.sala)}</small>
    </button>`).join("")}</div>`;
}

function renderProfessor(){
  const navItems = [
    { key:"inicio", label:"Início", icon:"home" },
    { key:"calendario", label:"Calendário", icon:"calendar" },
    { key:"horarios", label:"Horários", icon:"horarios" },
    { key:"turmas", label:"Turmas", icon:"users" },
    { key:"relatorios", label:"Relatórios", icon:"chart" },
    { key:"aulas", label:"Aulas & Chamadas", icon:"clipboard" },
    { key:"conteudos", label:"Conteúdos", icon:"book" },
    { key:"relconteudos", label:"Conteúdos por turma", icon:"chart" },
    { key:"avaliacoes", label:"Notas & atividades", icon:"cap" },
    { key:"aval", label:"Avaliações", icon:"star" },
    { key:"certificados", label:"Certificados", icon:"award" },
    { key:"suporte", label:"Suporte", icon:"lifebuoy" },
    { key:"perfil", label:"Meu perfil", icon:"user" },
  ];
  inicio.definirNav(navItems);
  inicio.registrarVisita(state.professorTab);
  const body = state.professorTab === "inicio" ? inicio.view()
    : state.professorTab === "calendario" ? calendarioProfessorView()
    : state.professorTab === "horarios" ? horarios.view()
    : state.professorTab === "turmas" ? professorTurmasView()
    : state.professorTab === "perfil" ? professorPerfilView()
    : state.professorTab === "suporte" ? suporte.view()
    : state.professorTab === "aulas" ? professorAulasView()
    : state.professorTab === "relatorios" ? professorRelatoriosView()
    : state.professorTab === "conteudos" ? professorConteudosView()
    : state.professorTab === "relconteudos" ? relatorioConteudosView()
    : state.professorTab === "aval" ? avaliacoesProfessorView()
    : state.professorTab === "certificados" ? certificadosGestaoView(state.data.professorTurmas)
    : professorAvaliacoesView();

  return shell({
    navItems, active: state.professorTab,
    headerSub: `PROFESSOR${state.data.professorDisciplinas.length ? " · " + state.data.professorDisciplinas.join(" · ").toUpperCase() : ""}`,
    headerTitle: greeting(state.data.professorNome),
    headerFoto: headerFotoHtml(fotoDoProfessor({ sexo: state.perfil?.sexo }), state.data.professorNome),
    bodyHtml: (state.professorTab !== "perfil" && professorFichaPendente() ? professorFichaAvisoHtml() : "") + body,
    navAction: "set-professor-tab",
  }) + professorTurmaModal() + horarios.modais();
}


/* ---------------- PROFESSOR > TURMAS ---------------- */
function professorTurmasView(){
  const turmas = state.data.professorTurmas || [];
  const inativas = state.data.professorTurmasInativas || [];
  if(turmas.length === 0 && inativas.length === 0){
    return `
      <h2 class="section-title">Minhas turmas</h2>
      <p class="section-eyebrow">Suas turmas e os alunos de cada uma.</p>
      <div class="teacher-empty-state"><strong>Nenhuma turma vinculada a você ainda.</strong><span>Crie uma em Horários ou fale com a secretaria.</span></div>`;
  }
  const card = (t, ativa) => {
    const qtd = (t.alunos || []).length;
    return `
      <button type="button" class="turma-card" style="${ativa ? "" : "opacity:.62;"}" data-action="professor-abrir-turma-modal" data-id="${escapeHtml(t.id)}">
        <div class="turma-card-head">
          <div>
            <div class="turma-card-nome">${escapeHtml(t.nome)}</div>
            ${t.disciplina ? `<div class="turma-card-disciplina">${escapeHtml(t.disciplina)}</div>` : ""}
          </div>
          <span class="turma-card-chevron">${ICONS.chevronRight}</span>
        </div>
        <div class="turma-card-meta">
          ${horarioTagsHtml(t.horario)}
          ${t.sala ? `<span class="turma-card-tag">Sala ${escapeHtml(t.sala)}</span>` : ""}
          ${t.escola ? `<span class="turma-card-tag">${ICONS.pinSmall} ${escapeHtml(t.escola)}</span>` : ""}
          <span class="turma-card-tag">${ICONS.users} ${qtd} aluno${qtd === 1 ? "" : "s"}</span>
          ${ativa ? "" : `<span class="turma-card-tag">Inativa</span>`}
        </div>
      </button>`;
  };
  const ativasHtml = turmas.length
    ? `<div class="grid-cards turma-cards-grid">${turmas.map(t => card(t, true)).join("")}</div>`
    : `<div class="teacher-empty-state"><strong>Nenhuma turma ativa.</strong><span>Abra uma turma desativada para reativar ou crie uma nova em Horários.</span></div>`;
  const inativasHtml = inativas.length ? `
    <h3 class="teacher-label" style="margin:22px 0 8px;">Turmas desativadas</h3>
    <div class="grid-cards turma-cards-grid">${inativas.map(t => card(t, false)).join("")}</div>` : "";
  return `
    <h2 class="section-title">Minhas turmas</h2>
    <p class="section-eyebrow">Toque numa turma para ver os alunos, fazer a chamada, lançar notas ou ativar/desativar.</p>
    ${state.professorTurmaErro && !state.professorTurmaDetalheId ? `<p class="teacher-error">${escapeHtml(state.professorTurmaErro)}</p>` : ""}
    ${ativasHtml}
    ${inativasHtml}`;
}

/* Pop-up da turma (professor): alunos, Fazer chamada, Lançar notas e a chavinha
   Ativa/Inativa (a mesma da secretaria). */
function professorTurmaModal(){
  const id = state.professorTurmaDetalheId;
  if(!id || state.screen !== "professor") return "";
  const ativas = state.data.professorTurmas || [];
  const inativas = state.data.professorTurmasInativas || [];
  const turma = [...ativas, ...inativas].find(t => t.id === id);
  if(!turma) return "";
  const ativa = ativas.some(t => t.id === id);
  const eu = state.authUser?.uid;
  const trocando = state.professorTurmaTrocandoId === id;
  const podeReativar = ativa || turma.atividadeAtualizadaPorId === eu;
  const alunos = [...(turma.alunos || [])].sort((a, b) => String(a).localeCompare(String(b), "pt-BR"));
  const listaAlunos = alunos.length
    ? `<div class="card flush">${alunos.map(nome => `<div class="row"><span style="font-size:14.5px;color:var(--ink);font-weight:500;">${escapeHtml(nome)}</span></div>`).join("")}</div>`
    : `<div class="teacher-empty-state"><strong>Nenhum aluno vinculado ainda.</strong><span>A secretaria vincula os alunos à turma.</span></div>`;
  const cor = ativa ? "#3E7A57" : "#8B929B";
  const chavinha = `
    <button type="button" class="attendance-btn" style="display:flex;align-items:center;gap:8px;padding:6px 9px;" data-action="professor-alternar-turma-ativa" data-id="${escapeHtml(id)}" data-ativar="${ativa ? "0" : "1"}" aria-label="${ativa ? "Desativar" : "Reativar"} turma ${escapeHtml(turma.nome)}" aria-pressed="${ativa}" ${trocando || !podeReativar ? "disabled" : ""}>
      <span aria-hidden="true" style="display:inline-flex;align-items:center;width:40px;height:24px;padding:3px;border-radius:99px;background:${cor};transition:background .15s;"><span style="display:block;width:18px;height:18px;border-radius:50%;background:#fff;transform:translateX(${ativa ? "16px" : "0"});transition:transform .15s;"></span></span>
      <span>${ativa ? "Ativa" : "Inativa"}</span>
    </button>`;
  const acoes = ativa
    ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="teacher-primary-btn" style="margin-top:0;" data-action="professor-abrir-turma-em" data-tab="aulas" data-id="${escapeHtml(id)}">Fazer chamada</button>
        <button type="button" class="attendance-btn" data-action="professor-abrir-turma-em" data-tab="avaliacoes" data-id="${escapeHtml(id)}">Lançar notas</button>
      </div>`
    : `<p class="section-eyebrow" style="margin:0;">${podeReativar ? "Turma desativada. Ative a chavinha para voltar a fazer chamada e lançar notas." : "Turma desativada pela secretaria. Só ela pode reativar."}</p>`;
  return `
  <div class="aluno-modal-backdrop" data-action="professor-fechar-turma-modal">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Detalhes da turma" data-action="noop">
      <div class="aluno-modal-head">
        <div>
          <h2>${escapeHtml(turma.nome)}</h2>
          <p class="section-eyebrow" style="margin:2px 0 0;">${escapeHtml(turma.disciplina || "")}${turma.disciplina && turma.horario ? " · " : ""}${escapeHtml(turma.horario || "")}${turma.sala ? ` · Sala ${escapeHtml(turma.sala)}` : ""}</p>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          ${chavinha}
          <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="professor-fechar-turma-modal" aria-label="Fechar">${ICONS.close}</button>
        </div>
      </div>
      ${state.professorTurmaErro ? `<p class="teacher-error">${escapeHtml(state.professorTurmaErro)}</p>` : ""}
      <div class="aluno-modal-section">
        <h3 class="teacher-label">${alunos.length} aluno${alunos.length === 1 ? "" : "s"}</h3>
        ${listaAlunos}
      </div>
      <div class="aluno-modal-section">${acoes}</div>
    </div>
  </div>`;
}

/* Aviso no topo do painel do professor enquanto a ficha pessoal não foi preenchida. */
function professorFichaPendente(){
  const f = state.perfil?.ficha || {};
  return !FICHA_CAMPOS.some(k => typeof f[k] === "string" && f[k].trim());
}

function professorFichaAvisoHtml(){
  return `
    <div class="profile-name-banner">
      <div class="profile-name-banner-text">
        <strong>Preencha sua ficha</strong>
        <p>Sua ficha pessoal ainda está vazia. Ela leva contato de emergência, alergias e tipo sanguíneo, e só a secretaria da sua unidade consegue consultar.</p>
      </div>
      <button type="button" class="teacher-primary-btn" style="margin-top:0;" data-action="professor-abrir-ficha">Preencher ficha</button>
    </div>`;
}

/* ---------------- FICHA PESSOAL (professor e equipe) ----------------
   Guardada em usuarios/{uid}.ficha. Só a própria pessoa edita; a
   secretaria consulta em Professores > "Ver ficha". */
const FICHA_CAMPOS = ["telefone", "nascimento", "endereco", "bairro", "cidade",
  "emergenciaNome", "emergenciaParentesco", "emergenciaTelefone",
  "tipoSanguineo", "alergias", "condicoes", "observacoes"];

const TIPOS_SANGUINEOS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

function fichaDoPerfil(perfil){
  const f = (perfil && perfil.ficha) || {};
  const out = {};
  FICHA_CAMPOS.forEach(k => { out[k] = typeof f[k] === "string" ? f[k] : ""; });
  return out;
}

function fichaFormAtual(){
  if(!state.fichaForm) state.fichaForm = fichaDoPerfil(state.perfil);
  return state.fichaForm;
}

function fichaFormCardHtml(){
  const f = fichaFormAtual();
  const bloqueado = state.fichaSalvando ? "disabled" : "";
  const input = (k, label, placeholder, tipo) => `
    <div class="ficha-campo">
      <label class="teacher-label" for="ficha-${k}">${label}</label>
      <input id="ficha-${k}" type="${tipo || "text"}" class="teacher-text-input" data-ficha="${k}" maxlength="120" placeholder="${escapeHtml(placeholder || "")}" value="${escapeHtml(f[k] || "")}" ${bloqueado} />
    </div>`;
  const area = (k, label, placeholder) => `
    <div class="ficha-campo ficha-campo-cheio">
      <label class="teacher-label" for="ficha-${k}">${label}</label>
      <textarea id="ficha-${k}" class="teacher-text-input ficha-textarea" data-ficha="${k}" maxlength="500" rows="2" placeholder="${escapeHtml(placeholder || "")}" ${bloqueado}>${escapeHtml(f[k] || "")}</textarea>
    </div>`;

  return `
    <div class="management-card management-card-wide">
      <h3>${ICONS.shield} Minha ficha</h3>
      <p>Informações para a escola te ajudar numa emergência e cuidar de você. A secretaria consegue ver estes dados; os outros perfis não.</p>

      <h4 class="ficha-secao">Dados pessoais</h4>
      <div class="ficha-grid">
        ${input("telefone", "Meu telefone / WhatsApp", "(46) 99999-9999", "tel")}
        ${input("nascimento", "Data de aniversário", "", "date")}
      </div>

      <h4 class="ficha-secao">Localização</h4>
      <div class="ficha-grid">
        <div class="ficha-campo-cheio">${input("endereco", "Endereço (rua e número)", "Rua das Flores, 123")}</div>
        ${input("bairro", "Bairro", "")}
        ${input("cidade", "Cidade", "Salto do Lontra")}
      </div>

      <h4 class="ficha-secao">Contato de emergência</h4>
      <div class="ficha-grid">
        ${input("emergenciaNome", "Nome", "Quem devemos chamar")}
        ${input("emergenciaParentesco", "Parentesco", "Ex.: esposo, mãe, irmã")}
        ${input("emergenciaTelefone", "Telefone", "(46) 99999-9999", "tel")}
      </div>

      <h4 class="ficha-secao">Saúde</h4>
      <div class="ficha-grid">
        <div class="ficha-campo">
          <label class="teacher-label" for="ficha-tipoSanguineo">Tipo sanguíneo</label>
          <select id="ficha-tipoSanguineo" class="teacher-text-input" data-ficha="tipoSanguineo" ${bloqueado}>
            <option value="" ${!f.tipoSanguineo ? "selected" : ""}>Não informar</option>
            ${TIPOS_SANGUINEOS.map(t => `<option value="${t}" ${f.tipoSanguineo === t ? "selected" : ""}>${t}</option>`).join("")}
          </select>
        </div>
        ${area("alergias", "Alergias", "Medicamentos, alimentos, picadas… ou escreva “nenhuma”")}
        ${area("condicoes", "Condições de saúde e medicamentos de uso contínuo", "Ex.: diabetes, hipertensão, asma")}
        ${area("observacoes", "Outras observações", "Algo mais que a escola deva saber")}
      </div>

      <button class="teacher-primary-btn" data-action="salvar-minha-ficha" ${bloqueado}>${state.fichaSalvando ? "Salvando…" : "Salvar minha ficha"}</button>
      ${state.fichaErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(state.fichaErro)}</p>` : ""}
      ${state.fichaMensagem ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(state.fichaMensagem)}</p>` : ""}
    </div>`;
}

async function salvarMinhaFicha(){
  const f = fichaFormAtual();
  const limpa = {};
  FICHA_CAMPOS.forEach(k => { limpa[k] = String(f[k] || "").trim().slice(0, 500); });
  state.fichaErro = "";
  state.fichaMensagem = "";
  if(limpa.nascimento && !/^\d{4}-\d{2}-\d{2}$/.test(limpa.nascimento)){
    state.fichaErro = "Confira a data de aniversário.";
    render();
    return;
  }
  const comEmergencia = limpa.emergenciaNome || limpa.emergenciaParentesco;
  if(comEmergencia && !limpa.emergenciaTelefone){
    state.fichaErro = "Informe também o telefone do contato de emergência.";
    render();
    return;
  }
  state.fichaSalvando = true;
  render();
  try {
    const ficha = { ...limpa, atualizadaEm: new Date().toISOString() };
    await updateDoc(doc(db, "usuarios", state.authUser.uid), { ficha });
    state.perfil = { ...state.perfil, ficha };
    state.fichaForm = null;
    state.fichaMensagem = "Ficha salva. A secretaria já consegue ver.";
  } catch(err){
    console.error("Erro ao salvar ficha:", err?.code, err);
    state.fichaErro = err?.code === "permission-denied"
      ? "Sem permissão para salvar a ficha. Avise o suporte (as regras do Firestore precisam liberar o campo “ficha”)."
      : "Não foi possível salvar agora. Tente de novo.";
  } finally {
    state.fichaSalvando = false;
    render();
  }
}

/* Secretaria: lê a ficha de outra pessoa (só leitura). */
async function abrirFichaUsuario(uid, nome){
  state.fichaModalAberto = true;
  state.fichaModalNome = nome || "";
  const prof = (state.gestaoProfessores || []).find(p => p.id === uid);
  state.fichaModalEmail = prof?.email || "";
  state.fichaModalDisciplinas = prof?.disciplinas || [];
  state.fichaModalDados = null;
  state.fichaModalErro = "";
  state.fichaModalCarregando = true;
  render();
  try {
    const snap = await getDoc(doc(db, "usuarios", uid));
    if(!snap.exists()){
      state.fichaModalErro = "Este professor ainda não tem login/cadastro de perfil, então não há ficha.";
    } else {
      state.fichaModalDados = fichaDoPerfil(snap.data());
      state.fichaModalDados.atualizadaEm = (snap.data().ficha && snap.data().ficha.atualizadaEm) || "";
    }
  } catch(err){
    console.error("Erro ao ler ficha:", err?.code, err);
    state.fichaModalErro = err?.code === "permission-denied"
      ? "Sem permissão para ler a ficha desta pessoa (regras do Firestore)."
      : "Não foi possível carregar a ficha agora.";
  } finally {
    state.fichaModalCarregando = false;
    render();
  }
}

function fichaModoLeituraHtml(f, op){
  op = op || {};
  const vazio = `<span style="color:var(--slate);font-weight:400;">não informado</span>`;
  const tel = (n) => n ? `<a href="tel:${encodeURIComponent(n)}" style="color:var(--ink);">${escapeHtml(n)}</a>` : vazio;
  const txt = (v) => v ? escapeHtml(v) : vazio;
  const local = [f.endereco, f.bairro, f.cidade].filter(Boolean).join(" · ");
  const emergencia = f.emergenciaNome || f.emergenciaTelefone
    ? `${escapeHtml(f.emergenciaNome || "—")}${f.emergenciaParentesco ? ` (${escapeHtml(f.emergenciaParentesco)})` : ""}`
    : "";
  const whats = telefoneValido(f.emergenciaTelefone)
    ? ` <a class="aniversario-btn" style="margin-left:6px;" href="${whatsappLink(telefoneValido(f.emergenciaTelefone))}" target="_blank" rel="noopener">WhatsApp</a>` : "";
  return `
    <dl class="perfil-dados ficha-leitura">
      ${op.recreacao ? "" : `<div><dt>Telefone</dt><dd>${tel(f.telefone)}</dd></div>`}
      <div><dt>Aniversário</dt><dd>${f.nascimento ? formatarDataBr(f.nascimento) : vazio}</dd></div>
      <div><dt>Localização</dt><dd>${txt(local)}</dd></div>
      <div><dt>Contato de emergência</dt><dd>${emergencia ? emergencia : vazio}</dd></div>
      <div><dt>Telefone de emergência</dt><dd>${tel(f.emergenciaTelefone)}${whats}</dd></div>
      ${op.recreacao ? "" : `<div><dt>Tipo sanguíneo</dt><dd>${txt(f.tipoSanguineo)}</dd></div>`}
      <div><dt>Alergias</dt><dd>${txt(f.alergias)}</dd></div>
      <div><dt>${op.recreacao ? "Medicações" : "Condições / medicamentos"}</dt><dd>${txt(f.condicoes)}</dd></div>
      <div><dt>Observações</dt><dd>${txt(f.observacoes)}</dd></div>
    </dl>`;
}

function fichaUsuarioModal(){
  if(!state.fichaModalAberto) return "";
  let corpo;
  if(state.fichaModalCarregando) corpo = `<p class="section-eyebrow" style="margin:6px 0;">Carregando ficha…</p>`;
  else if(state.fichaModalErro) corpo = `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:13px;">${escapeHtml(state.fichaModalErro)}</p>`;
  else if(state.fichaModalDados){
    const d = state.fichaModalDados;
    const vazia = FICHA_CAMPOS.every(k => !d[k]);
    corpo = vazia
      ? `<div class="teacher-empty-state"><strong>Ficha ainda não preenchida.</strong><span>O professor preenche em “Meu perfil”.</span></div>`
      : fichaModoLeituraHtml(d) + (d.atualizadaEm ? `<p class="section-eyebrow" style="margin-top:12px;">Atualizada em ${formatarDataBr(d.atualizadaEm.slice(0, 10))}</p>` : "");
  } else corpo = "";
  return `
  <div class="aluno-modal-backdrop" data-action="fechar-ficha-usuario">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Ficha do professor" data-action="noop">
      <div class="aluno-modal-head">
        <div>
          <h2>${escapeHtml(state.fichaModalNome)}</h2>
          <p class="section-eyebrow" style="margin:2px 0 0;">${escapeHtml(state.fichaModalDisciplinas.join(" · ") || "Professor(a)")}${state.fichaModalEmail ? ` · ${escapeHtml(state.fichaModalEmail)}` : ""}</p>
        </div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="fechar-ficha-usuario" aria-label="Fechar">${ICONS.close}</button>
      </div>
      <div class="aluno-modal-section">${corpo}</div>
    </div>
  </div>`;
}

/* ---------------- FICHA DO ALUNO ----------------
   Guardada em alunos/{id}.ficha (mesmos campos da ficha de professor/equipe,
   mais preenchidaPor e ciencia). Fica no documento do aluno — e não em
   usuarios/ — porque o aluno da Recreação não tem login.

   Quem preenche:
     · Recreação ............ só o responsável (sem tipo sanguíneo; só alergias e medicações)
     · 18 anos ou mais ...... o próprio aluno (o responsável só enxerga)
     · menor de 18 .......... o aluno pode preencher e o responsável também; quando o
                              aluno salva, fica "aguardando ciência" até o responsável
                              revisar e confirmar. Sem data de nascimento = tratado como menor.
   A idade vem do cadastro (aluno.nascimento); se a secretaria ainda não
   preencheu, usa a data que a pessoa informou na própria ficha. */
function idadeEmAnos(iso){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return null;
  const [a, m, d] = iso.split("-").map(Number);
  const h = new Date(dataDeHojeISO() + "T00:00:00");
  let idade = h.getFullYear() - a;
  if(h.getMonth() + 1 < m || (h.getMonth() + 1 === m && h.getDate() < d)) idade--;
  return idade;
}

function alunoFichaInfo(aluno){
  const recreacao = ehTurmaDeRecreacao(aluno.turma);
  const nascimento = aluno.nascimento || (aluno.ficha && aluno.ficha.nascimento) || "";
  const idade = idadeEmAnos(nascimento);
  const maior = !recreacao && idade !== null && idade >= 18;
  return { recreacao, idade, maior, nascimentoNoCadastro: !!aluno.nascimento };
}

function alunoFichaPreenchida(aluno){
  const f = aluno.ficha;
  return !!f && FICHA_CAMPOS.some(k => typeof f[k] === "string" && f[k].trim());
}

/* Situação da ficha, pra mostrar na família, no aluno e na secretaria. */
function alunoFichaStatus(aluno){
  const info = alunoFichaInfo(aluno);
  const f = aluno.ficha;
  if(!alunoFichaPreenchida(aluno)){
    return { tom: "pendente", texto: info.recreacao ? "Aguardando o responsável preencher"
      : info.maior ? "Aguardando o aluno preencher" : "Ainda não preenchida" };
  }
  if(!info.recreacao && !info.maior && !(f.ciencia && f.ciencia.em)){
    return { tom: "pendente", texto: "Preenchida pelo aluno — aguardando a ciência do responsável" };
  }
  const por = f.preenchidaPor === "responsavel" ? "pelo responsável" : "pelo aluno";
  const quando = f.atualizadaEm ? ` em ${formatarDataBr(f.atualizadaEm.slice(0, 10))}` : "";
  const ciente = (!info.recreacao && !info.maior && f.ciencia && f.ciencia.nome) ? ` · responsável ciente: ${f.ciencia.nome}` : "";
  return { tom: "ok", texto: `Preenchida ${por}${quando}${ciente}` };
}

function alunoFichaEstado(aluno){
  const est = state.alunoFicha;
  if(est.alunoId !== aluno.id){
    est.alunoId = aluno.id;
    est.form = null; est.salvando = false; est.erro = ""; est.mensagem = "";
  }
  if(!est.form){
    est.form = {};
    const f = aluno.ficha || {};
    FICHA_CAMPOS.forEach(k => { est.form[k] = typeof f[k] === "string" ? f[k] : ""; });
    if(!est.form.nascimento) est.form.nascimento = aluno.nascimento || "";
  }
  return est;
}

function alunoFichaView(aluno, quem){
  const info = alunoFichaInfo(aluno);
  const est = alunoFichaEstado(aluno);
  const f = est.form;
  const status = alunoFichaStatus(aluno);
  const primeiro = (aluno.nome || "").split(" ")[0] || "o aluno";
  const podeEditar = quem === "responsavel" ? (info.recreacao || !info.maior) : !info.recreacao;
  const bloqueado = est.salvando ? "disabled" : "";

  const titulo = quem === "aluno" ? "Minha ficha" : `Ficha de ${escapeHtml(primeiro)}`;
  let intro;
  if(quem === "responsavel" && info.recreacao){
    intro = `${escapeHtml(primeiro)} não tem login próprio na Recreação, então quem preenche é você. Só pedimos o essencial para cuidar bem dele(a): contato de emergência, alergias e medicações.`;
  } else if(quem === "responsavel" && info.maior){
    intro = `${escapeHtml(primeiro)} é maior de idade e preenche a própria ficha. Você pode apenas consultar.`;
  } else if(quem === "responsavel"){
    intro = `${escapeHtml(primeiro)} pode preencher a ficha, mas você precisa acompanhar: revise os dados e confirme em “Li e estou ciente”. Você também pode corrigir qualquer campo.`;
  } else if(info.maior){
    intro = "Informações para a escola te ajudar numa emergência e cuidar de você. A secretaria consegue ver estes dados.";
  } else {
    intro = "Você pode preencher a sua ficha, mas seu responsável precisa acompanhar e confirmar. Depois de salvar, avise ele(a) para olhar a aba de ficha.";
  }

  const cabecalho = `
    <h3>${ICONS.shield} ${titulo}</h3>
    <p>${intro}</p>
    <p class="section-eyebrow" style="margin:0 0 4px;"><strong style="color:${status.tom === "ok" ? "var(--green,#2E7D5B)" : "var(--gold,#B7791F)"};">${escapeHtml(status.texto)}</strong></p>`;

  // Somente leitura (responsável de aluno maior de idade)
  if(!podeEditar){
    return `
      <div class="management-card management-card-wide">
        ${cabecalho}
        ${alunoFichaPreenchida(aluno) ? fichaModoLeituraHtml(aluno.ficha, { recreacao: info.recreacao }) : ""}
      </div>`;
  }

  const input = (k, label, placeholder, tipo) => `
    <div class="ficha-campo">
      <label class="teacher-label" for="ficha-aluno-${k}">${label}</label>
      <input id="ficha-aluno-${k}" type="${tipo || "text"}" class="teacher-text-input" data-ficha-aluno="${k}" maxlength="120" placeholder="${escapeHtml(placeholder || "")}" value="${escapeHtml(f[k] || "")}" ${bloqueado} />
    </div>`;
  const area = (k, label, placeholder) => `
    <div class="ficha-campo ficha-campo-cheio">
      <label class="teacher-label" for="ficha-aluno-${k}">${label}</label>
      <textarea id="ficha-aluno-${k}" class="teacher-text-input ficha-textarea" data-ficha-aluno="${k}" maxlength="500" rows="2" placeholder="${escapeHtml(placeholder || "")}" ${bloqueado}>${escapeHtml(f[k] || "")}</textarea>
    </div>`;

  const dadosPessoais = [
    info.recreacao ? "" : input("telefone", quem === "aluno" ? "Meu telefone / WhatsApp" : "Telefone / WhatsApp do aluno", "(46) 99999-9999", "tel"),
    info.nascimentoNoCadastro ? "" : input("nascimento", "Data de nascimento", "", "date"),
  ].filter(Boolean).join("");

  const saude = info.recreacao
    ? `${area("alergias", "Alergias", "Alimentos, remédios, picadas… ou escreva “nenhuma”")}
       ${area("condicoes", "Medicações", "Remédios de uso contínuo ou que precisem ser dados na escola — ou escreva “nenhuma”")}
       ${area("observacoes", "Outras observações", "Algo mais que a escola deva saber")}`
    : `<div class="ficha-campo">
         <label class="teacher-label" for="ficha-aluno-tipoSanguineo">Tipo sanguíneo</label>
         <select id="ficha-aluno-tipoSanguineo" class="teacher-text-input" data-ficha-aluno="tipoSanguineo" ${bloqueado}>
           <option value="" ${!f.tipoSanguineo ? "selected" : ""}>Não informar</option>
           ${TIPOS_SANGUINEOS.map(t => `<option value="${t}" ${f.tipoSanguineo === t ? "selected" : ""}>${t}</option>`).join("")}
         </select>
       </div>
       ${area("alergias", "Alergias", "Medicamentos, alimentos, picadas… ou escreva “nenhuma”")}
       ${area("condicoes", "Condições de saúde e medicamentos de uso contínuo", "Ex.: asma, diabetes")}
       ${area("observacoes", "Outras observações", "Algo mais que a escola deva saber")}`;

  const precisaCiencia = quem === "responsavel" && !info.recreacao && !info.maior
    && alunoFichaPreenchida(aluno) && !(aluno.ficha.ciencia && aluno.ficha.ciencia.em);

  return `
    <div class="management-card management-card-wide">
      ${cabecalho}
      ${dadosPessoais ? `<h4 class="ficha-secao">Dados pessoais</h4><div class="ficha-grid">${dadosPessoais}</div>` : ""}

      <h4 class="ficha-secao">Localização</h4>
      <div class="ficha-grid">
        <div class="ficha-campo-cheio">${input("endereco", "Endereço (rua e número)", "Rua das Flores, 123")}</div>
        ${input("bairro", "Bairro", "")}
        ${input("cidade", "Cidade", "Salto do Lontra")}
      </div>

      <h4 class="ficha-secao">Contato de emergência</h4>
      <div class="ficha-grid">
        ${input("emergenciaNome", "Nome", "Quem devemos chamar")}
        ${input("emergenciaParentesco", "Parentesco", "Ex.: mãe, pai, avó")}
        ${input("emergenciaTelefone", "Telefone", "(46) 99999-9999", "tel")}
      </div>

      <h4 class="ficha-secao">Saúde</h4>
      <div class="ficha-grid">${saude}</div>

      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:6px;">
        <button class="teacher-primary-btn" data-action="salvar-ficha-aluno" data-quem="${quem}" ${bloqueado}>${est.salvando ? "Salvando…" : (quem === "aluno" ? "Salvar minha ficha" : "Salvar ficha")}</button>
        ${precisaCiencia ? `<button class="btn-secondary" data-action="ciente-ficha-aluno" ${bloqueado}>${ICONS.shield} Li e estou ciente</button>` : ""}
      </div>
      ${est.erro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(est.erro)}</p>` : ""}
      ${est.mensagem ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(est.mensagem)}</p>` : ""}
    </div>`;
}

function mensagemErroFichaAluno(err){
  return err?.code === "permission-denied"
    ? "Sem permissão para salvar a ficha. Avise a secretaria (as regras do Firestore precisam liberar o campo “ficha” do aluno)."
    : "Não foi possível salvar agora. Tente de novo.";
}

async function salvarFichaDoAluno(aluno, quem){
  const est = alunoFichaEstado(aluno);
  const info = alunoFichaInfo(aluno);
  const limpa = {};
  FICHA_CAMPOS.forEach(k => { limpa[k] = String(est.form[k] || "").trim().slice(0, 500); });
  if(info.recreacao){ limpa.tipoSanguineo = ""; limpa.telefone = ""; }
  est.erro = ""; est.mensagem = "";
  if(limpa.nascimento && !/^\d{4}-\d{2}-\d{2}$/.test(limpa.nascimento)){
    est.erro = "Confira a data de nascimento.";
    render(); return;
  }
  if((limpa.emergenciaNome || limpa.emergenciaParentesco) && !limpa.emergenciaTelefone){
    est.erro = "Informe também o telefone do contato de emergência.";
    render(); return;
  }
  est.salvando = true;
  render();
  try {
    const agora = new Date().toISOString();
    const ficha = {
      ...limpa,
      preenchidaPor: quem === "responsavel" ? "responsavel" : "aluno",
      atualizadaEm: agora,
      // responsável salvando já conta como ciente; se foi o aluno menor, volta a aguardar
      ciencia: quem === "responsavel" ? { nome: state.perfil?.nome || "Responsável", em: agora } : null,
    };
    await updateDoc(doc(db, "alunos", aluno.id), { ficha });
    aluno.ficha = ficha;
    est.form = null;
    est.mensagem = quem === "aluno" && !info.maior
      ? "Ficha salva. Agora peça para o seu responsável olhar e confirmar."
      : "Ficha salva. A secretaria já consegue ver.";
  } catch(err){
    console.error("Erro ao salvar ficha do aluno:", err?.code, err);
    est.erro = mensagemErroFichaAluno(err);
  } finally {
    est.salvando = false;
    render();
  }
}

/* Responsável confirma que acompanhou a ficha que o aluno menor preencheu. */
async function darCienciaFichaDoAluno(aluno){
  const est = alunoFichaEstado(aluno);
  est.erro = ""; est.mensagem = "";
  est.salvando = true;
  render();
  try {
    const ciencia = { nome: state.perfil?.nome || "Responsável", em: new Date().toISOString() };
    await updateDoc(doc(db, "alunos", aluno.id), { "ficha.ciencia": ciencia });
    aluno.ficha = { ...(aluno.ficha || {}), ciencia };
    est.mensagem = "Obrigado! Ciência registrada.";
  } catch(err){
    console.error("Erro ao registrar ciência da ficha:", err?.code, err);
    est.erro = mensagemErroFichaAluno(err);
  } finally {
    est.salvando = false;
    render();
  }
}

/* Secretaria: bloco só de leitura dentro do modal do aluno. */
function alunoFichaSecretariaHtml(aluno){
  const info = alunoFichaInfo(aluno);
  const status = alunoFichaStatus(aluno);
  return `
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Ficha de saúde e emergência</h3>
        <p class="section-eyebrow" style="margin:0 0 8px;"><strong style="color:${status.tom === "ok" ? "var(--green,#2E7D5B)" : "var(--gold,#B7791F)"};">${escapeHtml(status.texto)}</strong></p>
        ${alunoFichaPreenchida(aluno)
          ? fichaModoLeituraHtml(aluno.ficha, { recreacao: info.recreacao })
          : `<p class="section-eyebrow" style="margin:6px 0;">${info.recreacao ? "O responsável preenche em “Ficha”, no acesso dele." : info.maior ? "O aluno preenche em “Minha ficha”." : "O aluno ou o responsável preenche no acesso da família."}</p>`}
      </div>`;
}

/* ---------------- PROFESSOR > MEU PERFIL ---------------- */
function professorPerfilView(){
  const nome = (state.data.professorNome || state.perfil?.nome || "").trim();
  const email = state.authUser?.email || "—";
  const disciplinas = state.data.professorDisciplinas || [];
  const unidades = [...new Set((state.data.professorTurmas || []).map(t => t.escola).filter(Boolean))];
  const abasProf = [
    { key: "dados", label: "Meus dados", icon: ICONS.user },
    { key: "senha", label: "Trocar minha senha", icon: ICONS.key },
    { key: "ficha", label: "Minha ficha", icon: ICONS.shield },
    { key: "manuais", label: "Manuais e materiais", icon: ICONS.book },
  ];
  const ativaProf = perfilSubTabAtiva(abasProf);
  const manuaisProf = MANUAIS_INSTITUICAO.filter(m => m.professor);
  const manuaisProfProntos = manuaisProf.filter(m => m.url && m.url !== "#").length;
  const chips = [...disciplinas.map(d => `<span class="perfil-chip">${ICONS.book} ${escapeHtml(d)}</span>`),
                 ...unidades.map(u => `<span class="perfil-chip">${ICONS.pinSmall} ${escapeHtml(u)}</span>`)].join("");

  return `
    <h2 class="section-title">Meu perfil</h2>
    <p class="section-eyebrow">Seus dados de acesso, a ficha que a secretaria usa em caso de emergência e os manuais de apoio.</p>

    <section class="perfil-hero">
      <div class="perfil-hero-foto">${avatarHtml(fotoDoProfessor({ sexo: state.perfil?.sexo }), iniciaisDoNome(nome || "Professor"), "avatar-foto-perfil")}</div>
      <div class="perfil-hero-info">
        <span class="perfil-hero-badge">Professor(a)</span>
        <h2>${escapeHtml(nome || "Professor(a)")}</h2>
        <p>${escapeHtml(email)}</p>
        <div class="perfil-chips">${chips}</div>
      </div>
    </section>

    ${perfilSubNavHtml(abasProf)}
    ${ativaProf === "dados" ? `
      <div class="management-card management-card-wide">
        <h3>${ICONS.user} Meus dados</h3>
        <p>Nome e disciplinas são cadastrados pela secretaria. Se algo estiver errado, avise por lá.</p>
        <dl class="perfil-dados">
          <div><dt>Nome</dt><dd>${escapeHtml(nome || "—")}</dd></div>
          <div><dt>E-mail de acesso</dt><dd>${escapeHtml(email)}</dd></div>
          <div><dt>Disciplinas</dt><dd>${escapeHtml(disciplinas.join(", ") || "—")}</dd></div>
        </dl>
      </div>`
    : ativaProf === "senha" ? perfilSenhaCardHtml("Esqueceu a senha atual? Peça para a secretaria definir uma nova.")
    : ativaProf === "manuais" ? `
      <div class="manuais-cabecalho">
        <h2 class="section-title">Manuais e materiais de apoio</h2>
        <span class="manuais-progresso">${manuaisProfProntos} de ${manuaisProf.length} prontos</span>
      </div>
      <p class="section-eyebrow">Toque em um assunto para ver os guias. Os marcados como "Em breve" ainda serão produzidos.</p>
      ${manuaisAgrupadosHtml("professor")}`
    : fichaFormCardHtml()}`;
}

/* ---------------- PROFESSOR > AULAS DE HOJE ----------------
   Tela 1: só as turmas que têm aula hoje (pelo horário + remarcações),
   cada uma com o status da chamada. Tela 2 (ao tocar numa turma): a
   chamada em si, com botão pra voltar. */
const AULA_OK = ["normal", "alterada", "reposicao", "avulsa"];

function hhmmParaMin(hhmm){
  if(!/^\d{2}:\d{2}$/.test(hhmm || "")) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/* Status de uma aula frente à chamada: feita | andamento | atrasada | aguardando */
function statusChamadaDaAula(aula, registro, dataIso){
  if(registro) return "feita";
  const hoje = dataDeHojeISO();
  if(dataIso < hoje) return "atrasada";
  if(dataIso > hoje) return "aguardando";
  const agora = new Date().getHours() * 60 + new Date().getMinutes();
  const ini = hhmmParaMin(aula.inicio);
  const fim = hhmmParaMin(aula.fim) ?? (ini !== null ? ini + 60 : null);
  if(fim !== null && agora >= fim) return "atrasada";
  if(ini !== null && agora >= ini) return "andamento";
  return "aguardando";
}

function pillStatusChamada(st, registro){
  if(st === "feita"){
    const hora = registro?.registradoEm ? new Date(registro.registradoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
    return `<span class="pill pill-green">Chamada feita${hora ? ` · ${hora}` : ""}</span>`;
  }
  if(st === "atrasada") return `<span class="pill pill-red">Chamada pendente</span>`;
  if(st === "andamento") return `<span class="pill pill-gold">Em andamento</span>`;
  return `<span class="pill" style="background:rgba(18,32,50,.06);color:var(--slate);">Aguardando</span>`;
}

function resumoDeRegistro(d){
  const presencas = d.presencas || {};
  const valores = Object.values(presencas);
  return {
    conteudoTexto: d.conteudoTexto || "",
    observacao: d.observacao || "",
    presentes: valores.filter(v => v === "presente").length,
    faltas: valores.filter(v => v === "falta").length,
    justificadas: valores.filter(v => v === "justificada").length,
    total: valores.length,
    faltaram: Object.keys(presencas).filter(n => presencas[n] === "falta").sort((a, b) => a.localeCompare(b, "pt-BR")),
    registradoEm: d.registradoEm || "",
    professorNome: d.professorNome || "",
    professorId: d.professorId || "",
    turmaId: d.turmaId || "",
  };
}

/* Lê a chamada de hoje de cada turma do professor (um getDoc por turma —
   o id do documento já é turmaId_data). */
async function carregarChamadasDeHojeProfessor(){
  const turmas = state.data.professorTurmas || [];
  const data = dataDeHojeISO();
  state.professorChamadasHojeCarregando = true;
  render();
  try {
    const snaps = await Promise.all(turmas.map(t =>
      getDoc(doc(db, "registrosAula", `${t.id}_${data}`)).catch(() => null)));
    const out = {};
    snaps.forEach((snap, i) => { if(snap && snap.exists()) out[turmas[i].id] = resumoDeRegistro(snap.data()); });
    state.professorChamadasHoje = out;
    state.professorChamadasHojeData = data;   // a aba Início só confia nas chamadas quando são do dia de hoje
  } finally {
    state.professorChamadasHojeCarregando = false;
    render();
  }
}

function professorAulasHojeView(){
  const hoje = dataDeHojeISO();
  const todas = horarios.aulasDoDia(hoje).filter(o => AULA_OK.includes(o.status));
  // uma turma com dois encontros no mesmo dia aparece uma vez só (a chamada é por turma/dia)
  const porTurma = new Map();
  todas.forEach(o => { if(!porTurma.has(o.turma.id)) porTurma.set(o.turma.id, o); });
  const aulas = [...porTurma.values()];
  const feitas = aulas.filter(a => state.professorChamadasHoje[a.turma.id]).length;

  const cards = aulas.map(a => {
    const reg = state.professorChamadasHoje[a.turma.id];
    const st = statusChamadaDaAula(a, reg, hoje);
    const t = a.turma;
    const qtd = (t.alunos || []).length;
    return `
      <button type="button" class="aula-hoje-card ${st === "feita" ? "feita" : ""}" data-action="set-professor-class" data-id="${escapeHtml(t.id)}">
        <div class="aula-hoje-hora">${escapeHtml(a.inicio)}${a.fim ? `<small>${escapeHtml(a.fim)}</small>` : ""}</div>
        <div class="aula-hoje-info">
          <strong>${escapeHtml(t.nome)}</strong>
          <span>${escapeHtml([t.disciplina, a.sala ? "Sala " + a.sala : "", `${qtd} aluno${qtd === 1 ? "" : "s"}`].filter(Boolean).join(" · "))}</span>
          ${reg && reg.conteudoTexto ? `<span class="aula-hoje-conteudo">Conteúdo: ${escapeHtml(reg.conteudoTexto)}</span>` : ""}
        </div>
        <div class="aula-hoje-status">${pillStatusChamada(st, reg)}<span class="aula-hoje-ir">${st === "feita" ? "Revisar" : "Fazer chamada"} ${ICONS.chevronRight}</span></div>
      </button>`;
  }).join("");

  const vazio = `<div class="teacher-empty-state"><strong>Você não tem aula hoje.</strong><span>Se precisar registrar uma chamada fora do horário (reposição, por exemplo), use a opção abaixo.</span></div>`;
  const outras = (state.data.professorTurmas || []).length ? `
    <details class="aula-hoje-outras">
      <summary>Registrar chamada de outra turma</summary>
      ${professorTurmaSelect()}
    </details>` : "";

  return `
    <h2 class="section-title">Aulas de hoje</h2>
    <p class="section-eyebrow">${escapeHtml(dataDeHojeExtenso())}${aulas.length ? ` · ${feitas} de ${aulas.length} chamada${aulas.length === 1 ? "" : "s"} feita${feitas === 1 ? "" : "s"}` : ""}</p>
    <div class="pr-aulas-dica"><span>Você registra ou edita cada chamada em até ${CHAMADA_PRAZO_DIAS} dias após a aula. Consulte outros dias e regularize pendências em Relatórios.</span><button type="button" class="attendance-btn" data-action="set-professor-tab" data-key="relatorios">Ver relatórios</button></div>
    ${state.professorChamadasHojeCarregando && aulas.length ? `<p class="section-eyebrow">Verificando as chamadas de hoje…</p>` : ""}
    <div class="aula-hoje-list">${cards || vazio}</div>
    ${outras}`;
}

function professorAulasView(){
  const turma = professorTurmaAtual();
  if(!turma) return professorAulasHojeView();
  const present = turma.alunos.filter(aluno => (state.professorPresencas[`${turma.id}-${aluno}`] || "presente") === "presente").length;
  const rows = turma.alunos.map(aluno => {
    const key = `${turma.id}-${aluno}`;
    const status = state.professorPresencas[key] || "presente";
    return `<div class="attendance-row">
      <div class="attendance-student"><strong>${escapeHtml(aluno)}</strong><input class="teacher-observation" data-observation="${escapeHtml(key)}" value="${escapeHtml(state.professorObservacoes[key])}" placeholder="Observação (opcional)" /></div>
      <div class="attendance-actions">
        <button class="attendance-btn ${status === "presente" ? "active present" : ""}" data-action="set-presence" data-student="${escapeHtml(aluno)}" data-status="presente">Presente</button>
        <button class="attendance-btn ${status === "falta" ? "active absent" : ""}" data-action="set-presence" data-student="${escapeHtml(aluno)}" data-status="falta">Falta</button>
        <button class="attendance-btn ${status === "justificada" ? "active justified" : ""}" data-action="set-presence" data-student="${escapeHtml(aluno)}" data-status="justificada">Justificada</button>
      </div>
    </div>`;
  }).join("");

  const disciplina = turma.disciplina;
  const conteudosDaDisciplina = state.professorConteudosBanco[disciplina] || [];
  const bloqueado = state.professorRegistroCarregando ? "disabled" : "";
  const escolhido = conteudosDaDisciplina.find(c => c.id === state.professorConteudoSelecionadoId);
  let conteudoSelectHtml;
  let cadastroInlineHtml = "";
  if(state.professorConteudoCadastrando){
    conteudoSelectHtml = "";
    cadastroInlineHtml = `
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <input id="novo-conteudo-chamada" class="teacher-text-input" style="flex:1;min-width:200px;" placeholder="Digite o novo conteúdo" value="${escapeHtml(state.professorConteudoNovoTexto || "")}" ${state.professorConteudoSalvando ? "disabled" : ""} />
          <button type="button" class="teacher-primary-btn" data-action="cadastrar-conteudo-na-chamada" data-disciplina="${escapeHtml(disciplina)}" ${state.professorConteudoSalvando ? "disabled" : ""}>${state.professorConteudoSalvando ? "Adicionando…" : "Adicionar e usar hoje"}</button>
          <button type="button" class="attendance-btn" data-action="cancelar-novo-conteudo-chamada" ${state.professorConteudoSalvando ? "disabled" : ""}>Cancelar</button>
        </div>
        <p class="section-eyebrow" style="margin:4px 0 0;">Esse conteúdo também fica salvo no banco de ${escapeHtml(disciplina)}, na aba "Conteúdos".</p>`;
  } else if(state.professorConteudoSelecionadoId && !state.professorConteudoTrocando){
    conteudoSelectHtml = `
        <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin:0;">
          <div style="font-size:14.5px;color:var(--ink);">${escolhido ? escapeHtml(escolhido.texto) : "Conteúdo selecionado"}</div>
          <button type="button" class="attendance-btn" data-action="trocar-conteudo-chamada" ${bloqueado}>Trocar</button>
        </div>`;
  } else {
    conteudoSelectHtml = `
        <input id="lesson-content-busca" class="teacher-text-input" type="search" autocomplete="off" placeholder="Pesquisar conteúdo de ${escapeHtml(disciplina || "a disciplina")}…" value="${escapeHtml(state.professorConteudoBusca || "")}" ${bloqueado} />
        <div id="lesson-content-resultados" style="margin-top:8px;">${conteudoChamadaResultadosHtml(conteudosDaDisciplina)}</div>`;
  }

  const diaAnterior = !!state.professorChamadaData && state.professorChamadaData !== dataDeHojeISO();
  const rotuloRegistrar = state.professorRegistroSalvando ? "Salvando…" : (state.professorRegistroSalvo ? (diaAnterior ? "Salvar alterações" : "Conteúdo registrado") : "Registrar conteúdo");
  const carregandoAviso = state.professorRegistroCarregando ? `<p class="section-eyebrow" style="margin-top:10px;">Carregando a chamada de hoje…</p>` : "";

  return `
    <button type="button" class="attendance-btn" style="margin-bottom:12px;" data-action="professor-voltar-aulas">‹ Voltar às aulas de hoje</button>
    <h2 class="section-title">Chamada</h2>
    <p class="section-eyebrow">${escapeHtml(formatarDataBr(state.professorChamadaData || dataDeHojeISO()))}${state.professorChamadaData && state.professorChamadaData !== dataDeHojeISO() ? " · chamada de aula anterior" : ""}</p>
    <p class="pr-call-reminder">Lembrete: você pode registrar ou editar a chamada em até ${CHAMADA_PRAZO_DIAS} dias após a aula; depois disso, peça ajuste à secretaria. <button type="button" data-action="set-professor-tab" data-key="relatorios">Ver relatórios e pendências</button></p>
    <div class="teacher-panel">
      <div class="teacher-panel-head"><div><h2>${escapeHtml(turma.nome)} · ${escapeHtml(turma.disciplina)}</h2><p>${escapeHtml(turma.escola)} · ${escapeHtml(turma.horario)} · ${escapeHtml(turma.sala)}</p></div><span class="pill pill-green">${present}/${turma.alunos.length} presentes</span></div>
      <h3>Chamada</h3>
      <div class="attendance-list">${rows}</div>
      <div class="lesson-content">
        <label>Conteúdo trabalhado</label>
        ${conteudoSelectHtml}
        ${cadastroInlineHtml}
        <label for="lesson-observacao" style="margin-top:14px;">Observação da aula (opcional)</label>
        <textarea id="lesson-observacao" placeholder="Ex.: Turma dividida em grupos, retomar o exercício 4 na próxima aula." ${state.professorRegistroCarregando ? "disabled" : ""}>${escapeHtml(state.professorConteudoObservacao)}</textarea>
        ${state.professorRegistroErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(state.professorRegistroErro)}</p>` : ""}
        <button class="teacher-primary-btn" data-action="save-lesson-content" ${(state.professorRegistroSalvando || state.professorRegistroCarregando) ? "disabled" : ""}>${rotuloRegistrar}</button>
      </div>
      ${carregandoAviso}
    </div>`;
}

/* Lista pesquisável de conteúdos na chamada. Também é chamada direto pelo
   handler de digitação, pra atualizar só a lista sem tirar o foco do campo. */
function conteudoChamadaResultadosHtml(lista){
  const termos = normalizarBusca(state.professorConteudoBusca).split(/\s+/).filter(Boolean);
  const achados = lista.filter(c => { const alvo = normalizarBusca(c.texto); return termos.every(tk => alvo.includes(tk)); });
  const LIMITE = 30;
  const itens = achados.slice(0, LIMITE).map(c => `
    <button type="button" class="attendance-btn" style="display:block;width:100%;text-align:left;margin-bottom:6px;white-space:normal;${c.id === state.professorConteudoSelecionadoId ? "border-color:var(--gold);" : ""}" data-action="escolher-conteudo-chamada" data-id="${escapeHtml(c.id)}">${escapeHtml(c.texto)}</button>`).join("");
  const vazio = achados.length === 0
    ? `<div style="padding:8px 2px;font-size:14px;color:var(--slate);">${lista.length === 0 ? "Nenhum conteúdo cadastrado ainda para esta disciplina." : "Nenhum conteúdo encontrado para essa pesquisa."}</div>` : "";
  const mais = achados.length > LIMITE ? `<p class="section-eyebrow" style="margin:2px 0 8px;">Mostrando ${LIMITE} de ${achados.length} — digite mais para filtrar.</p>` : "";
  return `${itens}${vazio}${mais}
    <button type="button" class="attendance-btn" style="display:block;width:100%;text-align:left;" data-action="abrir-novo-conteudo-chamada">+ Cadastrar novo conteúdo${(state.professorConteudoBusca || "").trim() ? ` “${escapeHtml(state.professorConteudoBusca.trim())}”` : ""}</button>`;
}

function professorConteudosView(){
  if((state.data.professorDisciplinas || []).length === 0 && state.contSubTab !== "turma") return professorConteudosListaView();
  if(state.contSubTab === "turma"){
    return contSubAbasHtml() + relContCorpoHtml(`
    <h2 class="section-title">Conteúdos por turma</h2>
    <p class="section-eyebrow">Pesquise uma turma para ver o que já foi trabalhado nela, aula a aula.</p>`);
  }
  return contSubAbasHtml() + professorConteudosListaView();
}

function professorConteudosListaView(){
  const disciplinas = state.data.professorDisciplinas || [];
  if(disciplinas.length === 0){
    return `
      <h2 class="section-title">Conteúdos do semestre</h2>
      <p class="section-eyebrow">Você ainda não tem nenhuma disciplina cadastrada no seu perfil. Fale com a secretaria para vincular sua(s) disciplina(s) antes de cadastrar conteúdos.</p>`;
  }
  const disciplina = (state.professorConteudosDisciplinaSelecionada && disciplinas.includes(state.professorConteudosDisciplinaSelecionada))
    ? state.professorConteudosDisciplinaSelecionada
    : disciplinas[0];

  const cabecalhoDisciplina = disciplinas.length > 1 ? `
    <select id="conteudo-disciplina-select" class="teacher-text-input" style="margin-bottom:16px;">
      ${disciplinas.map(d => `<option value="${escapeHtml(d)}" ${d === disciplina ? "selected" : ""}>${escapeHtml(d)}</option>`).join("")}
    </select>` : `<p class="section-eyebrow" style="margin:2px 0 14px;">Disciplina: <strong style="color:var(--ink);">${escapeHtml(disciplina)}</strong></p>`;

  const lista = state.professorConteudosBanco[disciplina] || [];
  const itens = conteudosLinhasHtml("prof", disciplina, lista, state.professorConteudosCarregando);

  return `
    <h2 class="section-title">Conteúdos do semestre</h2>
    <p class="section-eyebrow">Cadastre aqui os conteúdos de cada disciplina — eles aparecem na hora da chamada, mesmo antes de você ter turmas vinculadas.</p>
    ${cabecalhoDisciplina}
    <div class="teacher-panel">
      <h3>Adicionar conteúdo</h3>
      <input id="novo-conteudo-banco" class="teacher-text-input" placeholder="Ex.: Frações equivalentes" value="${escapeHtml(state.professorConteudosNovoTextoGerenciar || "")}" ${state.professorConteudosSalvando ? "disabled" : ""} />
      <button class="teacher-primary-btn" style="margin-top:8px;" data-action="adicionar-conteudo-banco" data-disciplina="${escapeHtml(disciplina)}" ${state.professorConteudosSalvando ? "disabled" : ""}>${state.professorConteudosSalvando ? "Adicionando…" : "Adicionar à lista"}</button>
      ${state.professorConteudosErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(state.professorConteudosErro)}</p>` : ""}

      <h3 style="margin-top:22px;">Conteúdos cadastrados (${lista.length})</h3>
      <div class="card flush">${itens}</div>
    </div>`;
}

function professorAvaliacoesView(){
  const turma = professorTurmaAtual();
  if(!turma){
    return `
      <h2 class="section-title">Notas e atividades</h2>
      <p class="section-eyebrow">Selecione a turma em que deseja lançar uma atividade ou notas.</p>
      ${professorTurmaSelect()}`;
  }

  const bimestre = state.professorAvaliacaoBimestre === 2 ? 2 : 1;
  const todas = state.professorAtividadesTodas || [];
  const atividadesEtapa = todas.filter(a => Number(a.bimestre) === bimestre).sort((a, b) => (a.data || "").localeCompare(b.data || ""));
  const editando = atividadesEtapa.find(a => a.id === state.professorAtividadeEditandoId) || null;

  const rows = turma.alunos.map(aluno => {
    const key = `${turma.id}-${aluno}`;
    const valor = state.professorNotas[key] ?? "";
    return `<div class="grade-row"><strong>${escapeHtml(aluno)}</strong><input class="grade-input" data-grade="${escapeHtml(key)}" type="number" min="0" max="10" step="0.1" value="${escapeHtml(valor)}" placeholder="Nota" /></div>`;
  }).join("");

  const listaAtividades = atividadesEtapa.length ? `
    <h3 style="margin-top:22px;">Atividades lançadas nesta etapa (${atividadesEtapa.length})</h3>
    <div class="card flush">
      ${atividadesEtapa.map(a => `
        <div class="row">
          <div>
            <strong style="display:block;font-size:14px;color:var(--ink);">${escapeHtml(a.nome)}</strong>
            <span style="font-size:12px;color:var(--slate);">${escapeHtml(a.data || "")} · ${Object.keys(a.notas || {}).length} nota(s) lançada(s)</span>
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="attendance-btn" data-action="editar-atividade" data-id="${escapeHtml(a.id)}">Editar</button>
            <button type="button" class="attendance-btn" data-action="excluir-atividade" data-id="${escapeHtml(a.id)}" ${state.professorAtividadeExcluindoId === a.id ? "disabled" : ""}>${state.professorAtividadeExcluindoId === a.id ? "Excluindo…" : (state.professorAtividadeExcluirConfirmId === a.id ? "Confirmar exclusão?" : `${ICONS.trash} Excluir`)}</button>
          </div>
        </div>`).join("")}
    </div>` : "";

  const resumo = professorResumoMediasHtml(turma, todas);

  return `
    <h2 class="section-title">Notas e atividades</h2>
    <p class="section-eyebrow">Lance atividades e notas — o boletim do aluno é montado automaticamente a partir delas.</p>
    ${professorTurmaSelect()}
    <div class="teacher-class-list" style="grid-template-columns: repeat(2, minmax(0, 1fr)); max-width: 360px;">
      <button type="button" class="teacher-class-card ${bimestre === 1 ? "active" : ""}" data-action="set-bimestre" data-bimestre="1"><strong>1º bimestre</strong></button>
      <button type="button" class="teacher-class-card ${bimestre === 2 ? "active" : ""}" data-action="set-bimestre" data-bimestre="2"><strong>2º bimestre</strong></button>
    </div>
    <div class="teacher-panel">
      <div class="teacher-panel-head"><div><h2>${escapeHtml(turma.nome)}</h2><p>${escapeHtml(turma.escola)} · ${escapeHtml(turma.disciplina)}</p></div></div>
      ${editando ? `<p class="section-eyebrow" style="color:var(--gold-deep);">Editando "${escapeHtml(editando.nome)}" — salvar vai substituir as notas já lançadas para essa atividade.</p>` : ""}
      <label class="teacher-label" for="activity-name">Atividade ou avaliação</label>
      <input id="activity-name" class="teacher-text-input" placeholder="Ex.: Lista de exercícios — Frações" value="${escapeHtml(state.professorAtividadeNome || "")}" ${state.professorNotasSalvando ? "disabled" : ""} />
      <div class="grade-list">${rows}</div>
      <button class="teacher-primary-btn" data-action="save-grades" ${state.professorNotasSalvando ? "disabled" : ""}>${state.professorNotasSalvando ? "Salvando…" : (editando ? "Salvar alterações" : "Salvar notas da atividade")}</button>
      ${editando ? `<button type="button" class="attendance-btn" style="margin-top:10px;" data-action="cancelar-edicao-atividade">Cancelar edição e lançar nova atividade</button>` : ""}
      ${state.professorNotasErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(state.professorNotasErro)}</p>` : ""}
      ${state.professorNotasSalvas ? `<p class="teacher-success">Notas salvas — já aparecem no boletim do aluno e do responsável.</p>` : ""}
    </div>
    ${state.professorAtividadesErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:12px;">${escapeHtml(state.professorAtividadesErro)}</p>` : ""}
    ${state.professorAtividadesCarregando ? `<p class="section-eyebrow" style="margin-top:12px;">Carregando notas já lançadas…</p>` : listaAtividades}
    ${resumo}`;
}

/* ---------------- Certificados (lado de quem anexa: secretaria/professor) ----------------
   Compartilhada pelas abas "Certificados" da instituição e do professor —
   só muda a lista de turmas que cada uma passa (state.instTurmas ou
   state.data.professorTurmas). Recreação fica de fora: não tem módulo. */
function certificadosGestaoView(turmasDisponiveis){
  const turmas = (turmasDisponiveis || []).filter(t => !ehTurmaDeRecreacao(t.disciplina || t.nome));
  const intro = `
    <h2 class="section-title">Certificados</h2>
    <p class="section-eyebrow">Registre o certificado de cada aluno: turma, livro, ano e o link do Drive. Dá pra lançar certificados antigos (de 2020 em diante). A Recreação não entra: não tem livro pra certificar.</p>`;

  if(turmas.length === 0){
    return `${intro}<p class="section-eyebrow">Nenhuma turma disponível ainda.</p>`;
  }

  const turmaAtual = turmas.find(t => t.id === state.certTurmaId) || null;

  const seletor = `<div class="teacher-class-list">${turmas.map(t => `
    <button class="teacher-class-card ${turmaAtual && t.id === turmaAtual.id ? "active" : ""}" data-action="set-cert-turma" data-id="${t.id}">
      <span>${escapeHtml(t.disciplina || "")}</span><strong>${escapeHtml(t.nome)}</strong><small>${escapeHtml(t.escola || "")} · ${escapeHtml(t.horario || "")}</small>
    </button>`).join("")}</div>`;

  if(!turmaAtual){
    return `${intro}${seletor}`;
  }

  if(state.certCarregando && state.certListaTurmaId !== turmaAtual.id){
    return `${intro}${seletor}<p class="section-eyebrow" style="margin-top:16px;">Carregando certificados desta turma…</p>`;
  }

  const certsDaTurma = state.certListaTurmaId === turmaAtual.id ? (state.certLista || []) : [];
  const alunos = turmaAtual.alunos || [];
  const linhasAlunos = alunos.length
    ? alunos.map(alunoNome => certificadoAlunoRowHtml(alunoNome, certsDaTurma.filter(c => c.alunoNome === alunoNome), turmaAtual)).join("")
    : `<div style="padding:20px;font-size:14px;color:var(--slate);">Esta turma ainda não tem alunos.</div>`;

  return `
    ${intro}
    ${seletor}
    <div class="teacher-panel" style="margin-top:16px;">
      <div class="teacher-panel-head"><div><h2>${escapeHtml(turmaAtual.nome)}</h2><p>${escapeHtml(turmaAtual.escola || "")} · ${escapeHtml(turmaAtual.disciplina || "")}</p></div></div>
      ${state.certErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-bottom:8px;">${escapeHtml(state.certErro)}</p>` : ""}
      <div class="card flush">${linhasAlunos}</div>
    </div>`;
}

/* Uma linha por aluno: os certificados já anexados (cada um vira um link
   pro Drive) e, quando o formulário está aberto pra esse aluno, os campos
   pra anexar mais um módulo. */
function certificadoAlunoRowHtml(alunoNome, certs, turma){
  const formAberto = state.certFormAlunoNome === alunoNome;

  const chips = certs.length
    ? certs.map(c => `<span class="pill pill-green" style="margin:2px 6px 2px 0;"><a href="${escapeHtml(c.link)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none;">${ICONS.award} ${escapeHtml(c.livro || c.modulo || "")}${c.ano ? ` · ${escapeHtml(String(c.ano))}` : ""}</a></span>`).join("")
    : `<span style="font-size:12.5px;color:var(--slate);">Nenhum certificado anexado</span>`;

  const excluirBtns = certs.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;">${certs.map(c => `
    <button type="button" class="attendance-btn" data-action="excluir-certificado" data-id="${escapeHtml(c.id)}" ${state.certExcluindoId === c.id ? "disabled" : ""}>
      ${state.certExcluindoId === c.id ? "Excluindo…" : (state.certExcluirConfirmId === c.id ? `Excluir "${escapeHtml(c.livro || c.modulo || "")}${c.ano ? ` ${escapeHtml(String(c.ano))}` : ""}"?` : `${ICONS.trash} Excluir "${escapeHtml(c.livro || c.modulo || "")}${c.ano ? ` ${escapeHtml(String(c.ano))}` : ""}"`)}
    </button>`).join("")}</div>` : "";

  const anoSel = String(state.certFormAno || new Date().getFullYear());
  const desab = state.certSalvando ? "disabled" : "";
  const form = formAberto ? `
    <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;">
      <div style="flex:1;min-width:150px;">
        <label class="teacher-label" for="cert-form-turma">Turma</label>
        <input id="cert-form-turma" class="teacher-text-input" value="${escapeHtml((turma && turma.nome) || "")}" readonly disabled />
      </div>
      <div style="flex:1;min-width:150px;">
        <label class="teacher-label" for="cert-form-livro">Livro</label>
        <input id="cert-form-livro" class="teacher-text-input" value="${escapeHtml(state.certFormLivro)}" placeholder="Ex.: Guess What 2" ${desab} />
      </div>
      <div style="width:100px;">
        <label class="teacher-label" for="cert-form-ano">Ano</label>
        <select id="cert-form-ano" class="teacher-text-input" ${desab}>
          ${anosParaCertificado().map(a => `<option value="${a}" ${String(a) === anoSel ? "selected" : ""}>${a}</option>`).join("")}
        </select>
      </div>
      <div style="flex:2;min-width:220px;">
        <label class="teacher-label" for="cert-form-link">Link</label>
        <input id="cert-form-link" class="teacher-text-input" value="${escapeHtml(state.certFormLink)}" placeholder="https://drive.google.com/…" ${desab} />
      </div>
      <button type="button" class="teacher-primary-btn" data-action="salvar-certificado" data-aluno="${escapeHtml(alunoNome)}" ${desab}>${state.certSalvando ? "Salvando…" : "Salvar"}</button>
      <button type="button" class="attendance-btn" data-action="cancelar-certificado-form" ${desab}>Cancelar</button>
    </div>
    ${state.certFormErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:6px;">${escapeHtml(state.certFormErro)}</p>` : ""}` : "";

  return `
    <div class="row" style="flex-direction:column;align-items:stretch;gap:6px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <strong style="font-size:14px;color:var(--ink);">${escapeHtml(alunoNome)}</strong>
        <button type="button" class="attendance-btn" data-action="${formAberto ? "cancelar-certificado-form" : "abrir-certificado-form"}" data-aluno="${escapeHtml(alunoNome)}">${formAberto ? "Fechar" : "+ Certificado"}</button>
      </div>
      <div>${chips}</div>
      ${excluirBtns}
      ${form}
    </div>`;
}

/* ---------------- INSTITUIÇÃO DASHBOARD ---------------- */
function nomeEquipePendenteBanner(){
  return `
    <div class="profile-name-banner">
      <div class="profile-name-banner-text">
        <strong>Complete seu cadastro</strong>
        <p>Ainda não temos o seu nome salvo. Adicione para vermos você por aqui em vez de "Equipe".</p>
      </div>
      <div class="profile-name-form">
        <input id="profile-name-input" class="teacher-text-input" placeholder="Seu nome completo" value="${escapeHtml(state.perfilNomeInput || "")}" />
        <button class="teacher-primary-btn" data-action="save-profile-name" ${state.perfilNomeSalvando ? "disabled" : ""}>${state.perfilNomeSalvando ? "Salvando…" : "Salvar nome"}</button>
      </div>
      ${state.perfilNomeErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(state.perfilNomeErro)}</p>` : ""}
    </div>`;
}

function renderInstituicao(){
  const school = state.data.escolas[state.escolaSelecionadaId];
  const navItems = [
    { key:"inicio", label:"Início", icon:"home" },
    { key:"turmas", label:"Turmas", icon:"clipboard" },
    { key:"cursos", label:"Cursos e turmas", icon:"book" },
    { key:"calendario", label:"Calendário", icon:"calendar" },
    { key:"horarios", label:"Horários", icon:"horarios" },
    { key:"relatorio", label:"Relatório do dia", icon:"clipboard" },
    { key:"histchamadas", label:"Registrar histórico de chamada", icon:"clipboard" },
    { key:"conteudos", label:"Conteúdos", icon:"book" },
    { key:"relconteudos", label:"Conteúdos por turma", icon:"chart" },
    { key:"estatisticas", label:"Estatísticas", icon:"chart" },
    { key:"financeiro", label:"Financeiro", icon:"wallet" },
    { key:"alunos", label:"Alunos", icon:"users" },
    { key:"aniversarios", label:"Aniversários", icon:"cake" },
    { key:"solicitacoes", label:"Solicitações", icon:"megaphone" },
    { key:"professores", label:"Professores", icon:"users2" },
    { key:"responsaveis", label:"Responsáveis", icon:"users2" },
    { key:"contratos", label:"Contratos", icon:"fileText" },
    { key:"aval", label:"Avaliações", icon:"star" },
    { key:"certificados", label:"Certificados", icon:"award" },
    { key:"senhas", label:"Senhas e login", icon:"key" },
    { key:"gestao", label:"Gestão", icon:"building" },
    { key:"perfil", label:"Meu perfil", icon:"user" },
    ...(state.perfil?.dev ? [{ key:"dev", label:"Painel Dev", icon:"shield" }] : []),
  ];

  let body = "";
  inicio.definirNav(navItems);
  inicio.registrarVisita(state.instTab);
  if(state.instTab === "inicio") body = inicio.view();
  else if(state.instTab === "turmas") body = turmasView(school);
  else if(state.instTab === "cursos") body = cursosCfg.view();
  else if(state.instTab === "calendario") body = calendarioInstituicaoView(school);
  else if(state.instTab === "horarios") body = horarios.view();
  else if(state.instTab === "relatorio") body = relatorioDiaView(school);
  else if(state.instTab === "histchamadas") body = historicoChamadaInstituicaoView();
  else if(state.instTab === "conteudos") body = conteudosInstituicaoView(school);
  else if(state.instTab === "relconteudos") body = relatorioConteudosView();
  else if(state.instTab === "estatisticas") body = estatisticasView(school);
  else if(state.instTab === "financeiro") body = financeiroInstituicaoView(school);
  else if(state.instTab === "alunos") body = alunosView(school);
  else if(state.instTab === "aniversarios") body = aniversariosView(school);
  else if(state.instTab === "solicitacoes") body = solicitacoes.view();
  else if(state.instTab === "professores") body = professoresView(school);
  else if(state.instTab === "responsaveis") body = responsaveisView(school);
  else if(state.instTab === "contratos") body = contratosView(school);
  else if(state.instTab === "aval") body = avaliacoesInstituicaoView(school);
  else if(state.instTab === "certificados") body = certificadosGestaoView(state.instTurmas || []);
  else if(state.instTab === "senhas") body = senhasLoginView(school);
  else if(state.instTab === "gestao") body = gestaoInstituicaoView(school);
  else if(state.instTab === "perfil") body = perfilInstituicaoView(school);
  else if(state.instTab === "dev") body = dev.view();

  const temMaisDeUmaEscola = Object.keys(state.data.escolas).length > 1;
  const nomePessoaLogada = (state.perfil?.nome || "").trim();
  // A própria aba "Meu perfil" já tem o campo de nome — evita duplicar o
  // aviso/input ali em cima quando a pessoa já está na aba certa pra isso.
  const avisoNomePendente = (!nomePessoaLogada && state.instTab !== "perfil") ? nomeEquipePendenteBanner() : "";

  return shell({
    navItems, active: state.instTab,
    headerSub: "ÁREA DA INSTITUIÇÃO", headerTitle: greeting(nomePessoaLogada || "Equipe"),
    headerFoto: headerFotoHtml(fotoSecretariaDaEscola(school), nomePessoaLogada || "Equipe"),
    bodyHtml: avisoNomePendente + body,
    navAction: "set-inst-tab",
    schoolBadge: `${ICONS.pinSmall} ${escapeHtml(school.nome)} — ${escapeHtml(school.uf)}`,
    schoolBadgeClickable: temMaisDeUmaEscola,
  }) + alunoDetalheModal() + turmaDetalheModal() + turmasArquivadasModal() + horarios.modais() + professorTurmasModal() + transferirTurmaModal() + editarProfessorModal() + fichaUsuarioModal() + aniversarioMsgModal() + importarTurmasModal() + responsavelVinculoModal() + acessoUsuarioModal() + contratoModal(state.contrato, {
    cursos: cursosEModalidadesDaEscola(school?.nome || ""),
    alunos: state.instAlunos || [],
    turmas: state.instTurmas || [],
  }) + importarContratosModal(state, {
    cursos: cursosEModalidadesDaEscola(school?.nome || ""),
    turmas: state.instTurmas || [],
  }) + importContratosChipHtml(state) + contratoVisualizadorModal()
    + renovacaoModal(state.renovacao, { cursos: cursosEModalidadesDaEscola(school?.nome || "") })
    + terminoModalHtml() + avisoVencimentosModal();
}

function gestaoInstituicaoView(school){
  const subTabs = [
    { key: "cadastro", label: "Criar cadastro", icon: ICONS.user },
    { key: "acessos", label: "Senhas & acessos", icon: ICONS.key },
  ];
  const subNav = `<div class="subtab-bar">${subTabs.map(t => `
    <button type="button" class="subtab-btn ${state.gestaoSubTab === t.key ? "active" : ""}" data-action="set-gestao-subtab" data-key="${t.key}">
      ${t.icon}<span>${t.label}</span>
    </button>`).join("")}</div>`;

  let corpo;
  if(state.gestaoSubTab === "acessos") corpo = gestaoAcessosView();
  else corpo = gestaoCadastroView(school);

  // Resumo da unidade: números reais, vindos das mesmas listas que as
  // outras abas já carregam. Enquanto não chegam, mostra "—".
  const alunos = state.instAlunos;
  const professores = state.gestaoProfessores;
  const responsaveis = state.gestaoResponsaveis;
  const carregandoResumo = state.instAlunosCarregando || state.gestaoEquipeCarregando;
  const num = (lista) => Array.isArray(lista) && !carregandoResumo ? lista.length : "—";
  const semLogin = (Array.isArray(alunos) && Array.isArray(responsaveis) && !carregandoResumo)
    ? alunos.filter(a => !a.uid && !ehTurmaDeRecreacao(a.turma)).length + responsaveis.filter(r => !r.uid).length
    : "—";
  const tiles = [
    { rotulo: "Alunos", valor: num(Array.isArray(alunos) ? alunos.filter(a => a.situacao !== "cancelado") : alunos), icon: ICONS.users, aba: "alunos" },
    { rotulo: "Professores", valor: num(professores), icon: ICONS.users2, aba: "professores" },
    { rotulo: "Responsáveis", valor: num(responsaveis), icon: ICONS.user, aba: "responsaveis" },
    { rotulo: "Sem login", valor: semLogin, icon: ICONS.key, aba: null, alerta: semLogin !== "—" && semLogin > 0 },
  ];
  const resumo = `<div class="gestao-resumo">${tiles.map(t => {
    const conteudo = `
      <span class="gestao-tile-icon">${t.icon}</span>
      <span class="gestao-tile-valor">${t.valor}</span>
      <span class="gestao-tile-rotulo">${t.rotulo}</span>`;
    return t.aba
      ? `<button type="button" class="gestao-tile" data-action="set-inst-tab" data-key="${t.aba}" title="Abrir ${t.rotulo}">${conteudo}</button>`
      : `<button type="button" class="gestao-tile ${t.alerta ? "gestao-tile-alerta" : ""}" data-action="ver-sem-login" title="Ver só quem está sem login (alunos só de Recreação não contam: não têm login)">${conteudo}</button>`;
  }).join("")}</div>`;

  return `
    <div class="screen-layout screen-layout-gestao">
      <header class="screen-intro"><div><span class="screen-kicker">Administração</span><h2 class="section-title">Gestão da unidade</h2>
      <p class="section-eyebrow">Cadastros e acessos de ${escapeHtml(school.nome)}. Turmas de professores e vínculos de responsáveis ficam nas abas Professores e Responsáveis; contratos têm aba própria.</p></div></header>
      ${resumo}
      ${subNav}
      ${corpo}
      ${state.instituicaoMensagem ? `<p class="teacher-success institution-success">${escapeHtml(state.instituicaoMensagem)}</p>` : ""}
    </div>`;
}

/* Aba "Professores": lista de quem já está cadastrado na unidade, com um
   modal por professor pra ver/criar turmas dele. Antes vivia junto com
   "Responsáveis" numa aba só; agora cada um tem seu próprio menu. */
function professoresView(school){
  return `
    <h2 class="section-title">Professores</h2>
    <p class="section-eyebrow">${escapeHtml(school.nome)} · toque num professor para ver as turmas dele · o escudo abre a ficha (emergência, alergias, endereço)</p>
    ${professoresSection()}
    ${state.instituicaoMensagem ? `<p class="teacher-success institution-success">${escapeHtml(state.instituicaoMensagem)}</p>` : ""}`;
}

/* Aba "Responsáveis": lista de responsáveis cadastrados, com modal pra
   ajustar os alunos vinculados a cada um. */
function responsaveisView(school){
  return `
    <h2 class="section-title">Responsáveis</h2>
    <p class="section-eyebrow">${escapeHtml(school.nome)} · toque num responsável para editar os dados e os alunos vinculados</p>
    ${responsaveisSection()}
    ${state.instituicaoMensagem ? `<p class="teacher-success institution-success">${escapeHtml(state.instituicaoMensagem)}</p>` : ""}`;
}

/* Sub-aba "Criar cadastro": formulário único de matrícula/login de
   aluno, responsável, professor e equipe administrativa. */
function gestaoCadastroView(school){
  const role = state.novoUsuarioRole;
  // Aluno da Recreação não tem login próprio: quem acessa é o responsável.
  const alunoRecreacao = role === "aluno" && ehTurmaDeRecreacao(state.novoUsuarioTurma);
  const precisaLogin = role === "professor" || role === "instituicao" || role === "responsavel" || (role === "aluno" && !alunoRecreacao);

  const escolasDisponiveis = Object.entries(state.data.escolas || {}).map(([id, e]) => ({ id, nome: e.nome }));

  const cursosDisponiveis = role === "professor"
    ? cursosEModalidadesDasEscolas(state.novoUsuarioEscolasIds.length ? state.novoUsuarioEscolasIds : [state.escolaSelecionadaId])
    : cursosEModalidadesDaEscola(school.nome);

  const campoTurma = role === "aluno" ? `
        <label class="teacher-label" for="new-user-turma" style="margin-top:2px;">Curso</label>
        <select id="new-user-turma" class="teacher-text-input">
          <option value="" ${!state.novoUsuarioTurma ? "selected" : ""} disabled>Selecione o curso</option>
          ${cursosDisponiveis.map(curso => `<option value="${escapeHtml(curso)}" ${state.novoUsuarioTurma === curso ? "selected" : ""}>${escapeHtml(curso)}</option>`).join("")}
        </select>` : "";

  // Só mostra o seletor de unidade(s) se a instituição tiver mais de uma
  // escola vinculada — professor de unidade única não precisa escolher.
  const campoEscolasProfessor = ((role === "professor" || role === "instituicao") && escolasDisponiveis.length > 1) ? `
        <div class="responsavel-vinculo-list" style="margin-top:8px;">
          <p class="section-eyebrow" style="margin:6px 0 4px;">${role === "instituicao" ? "Terá acesso a qual(is) unidade(s)? Com mais de uma, ela escolhe a unidade ao entrar." : "Dá aula em qual(is) unidade(s)?"}</p>
          ${escolasDisponiveis.map(esc => `
            <label class="responsavel-vinculo-item">
              <input type="checkbox" data-action="toggle-escola-professor" data-escola="${escapeHtml(esc.id)}" ${state.novoUsuarioEscolasIds.includes(esc.id) ? "checked" : ""} />
              <span>${escapeHtml(esc.nome)}</span>
            </label>`).join("")}
        </div>` : "";

  const campoDisciplina = role === "professor" ? `
        <div class="responsavel-vinculo-list" style="margin-top:8px;">
          <p class="section-eyebrow" style="margin:6px 0 4px;">Disciplinas que dá aula (pode marcar mais de uma)</p>
          ${cursosDisponiveis.map(curso => `
            <label class="responsavel-vinculo-item">
              <input type="checkbox" data-action="toggle-disciplina-professor" data-curso="${escapeHtml(curso)}" ${state.novoUsuarioDisciplinas.includes(curso) ? "checked" : ""} />
              <span>${escapeHtml(curso)}</span>
            </label>`).join("")}
        </div>` : "";

  const campoContato = (role === "aluno" || role === "responsavel") ? `
        <input id="new-user-contato" class="teacher-text-input" placeholder="Contato (telefone ou e-mail) — opcional" value="${escapeHtml(state.novoUsuarioContato || "")}" />` : "";

  const campoParentesco = role === "responsavel"
    ? parentescoSelectHtml("new-user-parentesco", state.novoUsuarioParentesco) : "";

  // Define qual foto padrão a pessoa vai ter (ver FOTO_PADRAO). Só existe
  // pra aluno e professor — responsável tem uma foto única e a secretaria
  // é por unidade, nenhuma das duas depende do que a instituição escolhe aqui.
  const campoSexo = (role === "aluno" || role === "professor") ? `
        <label class="teacher-label" for="new-user-sexo" style="margin-top:2px;">${role === "aluno" ? "Aluno(a) é" : "Professor(a) é"}</label>
        <select id="new-user-sexo" class="teacher-text-input">
          <option value="" ${!state.novoUsuarioSexo ? "selected" : ""} disabled>Selecione</option>
          <option value="masculino" ${state.novoUsuarioSexo === "masculino" ? "selected" : ""}>${role === "aluno" ? "Menino" : "Homem"}</option>
          <option value="feminino" ${state.novoUsuarioSexo === "feminino" ? "selected" : ""}>${role === "aluno" ? "Menina" : "Mulher"}</option>
        </select>
        <p class="section-eyebrow" style="margin:4px 0 0;">Define a foto padrão que aparece na ficha e nas listas.</p>` : "";

  let campoVinculo = "";
  if(role === "responsavel"){
    if(state.gestaoAlunosCarregando){
      campoVinculo = `<p class="section-eyebrow" style="margin:6px 0;">Carregando lista de alunos…</p>`;
    } else if(!state.gestaoAlunosEscola || state.gestaoAlunosEscola.length === 0){
      campoVinculo = `<p class="section-eyebrow" style="margin:6px 0;">Nenhum aluno cadastrado nesta unidade ainda. Cadastre o aluno primeiro.</p>`;
    } else {
      campoVinculo = `
        <div class="responsavel-vinculo-list">
          <p class="section-eyebrow" style="margin:6px 0 4px;">Vincular a qual(is) aluno(s)?</p>
          ${state.gestaoAlunosEscola.map(a => `
            <label class="responsavel-vinculo-item">
              <input type="checkbox" data-action="toggle-vinculo-aluno" data-id="${escapeHtml(a.id)}" ${state.novoUsuarioAlunosVinculados.includes(a.id) ? "checked" : ""} />
              <span>${escapeHtml(a.nome)}${a.turma ? ` · ${escapeHtml(a.turma)}` : ""}</span>
            </label>`).join("")}
        </div>`;
    }
  }

  const campoLogin = precisaLogin ? `
        <input id="new-user-email" type="email" class="teacher-text-input" placeholder="E-mail de acesso" value="${escapeHtml(state.novoUsuarioEmail || "")}" />
        <input id="new-user-senha" type="text" class="teacher-text-input" placeholder="Senha provisória (mín. 6 caracteres)" value="${escapeHtml(state.novoUsuarioSenha || "")}" />
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          <button type="button" class="btn-secondary" data-action="gerar-senha-novo-usuario">Gerar outra senha</button>
          ${role === "aluno" || role === "responsavel" ? `<button type="button" class="btn-secondary" data-action="gerar-acesso-novo-usuario">Gerar outro login e senha</button>` : ""}
        </div>
        <p class="section-eyebrow" style="margin:4px 0 0;">${role === "aluno" || role === "responsavel" ? "Login e senha são gerados sozinhos a partir do nome — você pode editar." : "A senha é gerada sozinha; informe o e-mail da pessoa."}</p>` : "";

  const rotuloBotao = state.novoUsuarioSalvando
    ? "Salvando…"
    : (role === "aluno" ? "Cadastrar aluno" : role === "responsavel" ? "Cadastrar responsável" : "Criar usuário");

  const textoRodape = alunoRecreacao
    ? `Aluno da Recreação não tem login: cadastre-o aqui e crie o login só do responsável (tipo "Responsável"), vinculando a este aluno.`
    : precisaLogin
    ? `Ao salvar, aparece o botão para enviar login e senha pelo WhatsApp. Para trocar a senha depois, vá em Gestão > Senhas & acessos.`
    : `Esse cadastro fica só nas coleções do banco, sem login.`;

  const papeis = [
    { key: "aluno", label: "Aluno", icon: ICONS.cap },
    { key: "responsavel", label: "Responsável", icon: ICONS.user },
    { key: "professor", label: "Professor", icon: ICONS.book },
    { key: "instituicao", label: "Equipe", icon: ICONS.building },
  ];
  const chipsPapel = `<div class="papel-chips" role="group" aria-label="Tipo de cadastro">${papeis.map(p => `
    <button type="button" class="papel-chip ${role === p.key ? "active" : ""}" data-action="set-new-user-role" data-role="${p.key}" aria-pressed="${role === p.key}">
      ${p.icon}<span>${p.label}</span>
    </button>`).join("")}</div>`;

  const ajudaPorPapel = {
    aluno: {
      titulo: "Cadastro de aluno",
      itens: [
        "Recebe um IDALUNO sequencial (0001, 0002…) sozinho.",
        "Menino/Menina define a foto padrão na ficha e nas listas.",
        "Entra no app com o e-mail e a senha provisória que você definir (na Recreação não há login: só o responsável acessa).",
        "Cadastre o aluno antes do responsável, para poder vincular os dois.",
      ],
    },
    responsavel: {
      titulo: "Cadastro de responsável",
      itens: [
        "Marque os filhos já cadastrados para vincular.",
        "Vê calendário, notas, presença e financeiro de cada filho.",
        "Com mais de um filho, alterna entre eles no topo da tela.",
        "Os vínculos podem ser ajustados depois na aba Responsáveis.",
      ],
    },
    professor: {
      titulo: "Cadastro de professor",
      itens: [
        "Marque a(s) unidade(s) e a(s) disciplina(s) que ele dá.",
        "Homem/Mulher define a foto no cabeçalho e nas listas.",
        "As turmas são criadas depois, na aba Professores.",
        "Nome, disciplinas e foto podem ser editados em Professores.",
      ],
    },
    instituicao: {
      titulo: "Cadastro da equipe",
      itens: [
        "Acesso administrativo completo às unidades marcadas (por padrão, só a atual).",
        "A pessoa troca a própria senha em Meu perfil.",
        "Só cadastre quem realmente precisa ver dados financeiros e de alunos.",
      ],
    },
  };
  const ajuda = ajudaPorPapel[role] || ajudaPorPapel.aluno;

  const painelAcessoGerado = painelAcessoGeradoHtml();

  const formulario = `
    <div class="management-card management-card-wide gestao-form">
      <h3>Criar cadastro</h3>
      <p>Todo mundo ganha login (e-mail e senha) para entrar no app. Escolha o tipo e preencha os dados.</p>

      ${painelAcessoGerado}

      <p class="form-secao">1 · Quem é</p>
      ${chipsPapel}

      <p class="form-secao">2 · Dados</p>
      <input id="new-user-name" class="teacher-text-input" placeholder="Nome completo" value="${escapeHtml(state.novoUsuarioNome || "")}" />
      ${campoTurma}
      ${campoSexo}
      ${campoEscolasProfessor}
      ${campoDisciplina}
      ${campoVinculo}
      ${campoContato}
      ${campoParentesco}

      ${precisaLogin ? `<p class="form-secao">3 · Acesso ao app</p>` : ""}
      ${campoLogin}

      <button class="teacher-primary-btn" data-action="create-user" ${state.novoUsuarioSalvando ? "disabled" : ""}>${rotuloBotao}</button>
      ${state.instituicaoErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(state.instituicaoErro)}</p>` : ""}
      <p class="section-eyebrow" style="margin-top:8px;">${textoRodape}</p>
    </div>`;

  const painelAjuda = `
    <aside class="gestao-ajuda">
      <h4>${escapeHtml(ajuda.titulo)}</h4>
      <p>Como funciona</p>
      <ul>${ajuda.itens.map(i => `<li>${escapeHtml(i)}</li>`).join("")}</ul>
    </aside>`;

  return `<div class="gestao-cadastro-layout">${formulario}${painelAjuda}</div>`;
}

/* ------------------------------------------------------------------
   Sub-aba "Senhas & acessos": um lugar só pra secretaria achar qualquer
   pessoa da unidade (aluno, professor ou responsável), trocar a senha
   dela e, se precisar, excluir o cadastro. Antes isso estava espalhado
   (senha não existia; excluir aluno só dentro da ficha; excluir
   responsável não existia) e qualquer troca de senha virava chamado pro
   desenvolvedor.
   ------------------------------------------------------------------ */
/* ==================================================================
   Aba "Senhas e login"
   ------------------------------------------------------------------
   Toda senha que o sistema gera para aluno ou responsável fica guardada
   em credenciais/{uid} (só a equipe administrativa da unidade consegue
   ler — veja FIRESTORE-CREDENCIAIS.md). Como a família não troca a
   senha, a que está guardada é sempre a que vale: "esqueci a senha" vira
   localizar a pessoa e reenviar a mesma senha.
   ================================================================== */
async function guardarCredencial({ uid, tipo, nome, email, senha, escolaId, docId }){
  if(!uid || !senha) return false;
  const dados = {
    uid, tipo: tipo || "", nome: nome || "", email: email || "", senha,
    escolaId: escolaId || "", docId: docId || "", atualizadaEm: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, "credenciais", uid), dados);
    if(state.senhasLoginCreds && state.senhasLoginEscolaId === dados.escolaId) state.senhasLoginCreds[uid] = dados;
    return true;
  } catch(err){
    console.warn("Não consegui guardar a senha em credenciais:", err?.code || err);
    return false;
  }
}

async function apagarCredencial(uid){
  if(!uid) return;
  try { await deleteDoc(doc(db, "credenciais", uid)); }
  catch(err){ console.warn("Não consegui apagar a credencial:", err?.code || err); }
  if(state.senhasLoginCreds) delete state.senhasLoginCreds[uid];
}

async function credencialDoUid(uid){
  if(!uid) return null;
  if(state.senhasLoginCreds && state.senhasLoginCreds[uid]) return state.senhasLoginCreds[uid];
  try {
    const snap = await getDoc(doc(db, "credenciais", uid));
    return snap.exists() ? snap.data() : null;
  } catch(_err){ return null; }
}

/* Recria o login de quem já tem acesso (sem Cloud Function): cria uma conta
   NOVA (e-mail novo, senha nova), aponta o cadastro pra ela e apaga o perfil
   e a senha guardada da conta antiga. A conta antiga continua existindo no
   Authentication, mas sem perfil — dá pra apagá-la em lote pelo console. */
async function recriarLoginDaPessoa(p, usados){
  const dominio = p.tipo === "aluno" ? DOMINIO_ALUNO : DOMINIO_RESPONSAVEL;
  // O e-mail antigo da própria pessoa não conta como "ocupado": se a conta
  // antiga já foi apagada do Authentication ele está livre e volta limpo; se
  // ainda existir, a criação cai sozinha na próxima variação.
  const meu = String(p.email || "").toLowerCase();
  const emails = variantesDeEmail(p.ref.nome, dominio).filter(e => e.toLowerCase() === meu || !usados.includes(e.toLowerCase()));
  if(emails.length === 0) throw new Error("sem login livre para esse nome");
  const senha = senhaProvisoria();
  const antigoUid = p.uid;
  const r = p.tipo === "aluno"
    ? await criarLoginParaAluno(p.ref, emails, senha)
    : await criarLoginParaResponsavelComAlternativas(p.ref, emails, senha);
  let limpou = true;
  try { await deleteDoc(doc(db, "usuarios", antigoUid)); }
  catch(e){ limpou = false; console.warn("Não consegui apagar o perfil do login antigo:", e?.code || e); }
  await apagarCredencial(antigoUid);
  p.ref.uid = r.uid;
  p.ref.email = r.email;
  p.ref.acessoEnviadoEm = "";
  try { await updateDoc(doc(db, p.tipo === "aluno" ? "alunos" : "responsaveis", p.ref.id), { acessoEnviadoEm: "" }); } catch(_e){ /* ignora */ }
  usados.push(r.email.toLowerCase());
  return { uid: r.uid, email: r.email, senha, limpou };
}

/* Login "fora do padrão": domínio errado pro tipo (aluno x responsável) ou
   parte antes do @ que não vem do nome do cadastro (nome.sobrenome,
   nome.i.sobrenome, nome.meio.sobrenome ou nome.sobrenome2..6). */
function loginForaDoPadrao(tipo, nome, email){
  const e = String(email || "").trim().toLowerCase();
  if(!e) return false;
  const dominio = tipo === "aluno" ? DOMINIO_ALUNO : DOMINIO_RESPONSAVEL;
  const [local, dom] = e.split("@");
  if(!local || dom !== dominio) return true;
  return !variantesDeEmail(nome, dominio).map(v => v.split("@")[0]).includes(local);
}

/* A lista completa (todos os alunos e responsáveis com login/senha) fica
   escondida. Só abre depois que quem está logado digita a PRÓPRIA senha de
   entrada (reautenticação do Firebase) e fecha sozinha após 10 minutos. */
const SENHAS_LISTA_MINUTOS = 10;
function senhasListaLiberada(){
  return Date.now() < (state.senhasLoginLiberadaAte || 0);
}
function bloquearListaDeSenhas(){
  state.senhasLoginLiberadaAte = 0;
  state.senhasLoginPedindoSenha = false;
  state.senhasLoginSenhaErro = "";
  state.senhasLoginVisiveis = {};
}

function credenciaisCarregadas(){
  return !!state.senhasLoginCreds && state.senhasLoginEscolaId === state.escolaSelecionadaId;
}

async function carregarCredenciais(escolaId){
  if(!escolaId || state.senhasLoginCarregando) return;
  state.senhasLoginCarregando = true;
  state.senhasLoginErro = "";
  render();
  try {
    const snap = await getDocs(query(collection(db, "credenciais"), where("escolaId", "==", escolaId)));
    const mapa = {};
    snap.forEach(d => { mapa[d.id] = d.data(); });
    state.senhasLoginCreds = mapa;
    state.senhasLoginEscolaId = escolaId;
  } catch(err){
    state.senhasLoginCreds = null;
    state.senhasLoginErro = err?.code === "permission-denied"
      ? "O Firebase não deixou ler as senhas guardadas. Publique as regras da coleção “credenciais” (passo a passo em FIRESTORE-CREDENCIAIS.md) e tente de novo."
      : `Não consegui carregar as senhas agora${err?.code ? ` (${err.code})` : ""}.`;
  } finally {
    state.senhasLoginCarregando = false;
    render();
  }
}

/* Alunos (menos os só de Recreação, que não têm login) e responsáveis da
   unidade, cada um com o login e a senha guardada, se houver. */
function pessoasDaAbaSenhas(){
  const creds = credenciaisCarregadas() ? state.senhasLoginCreds : {};
  const montar = (tipo, ref) => {
    const cred = ref.uid ? creds[ref.uid] : null;
    const qtd = (ref.alunosIds || []).length;
    return {
      tipo, ref, uid: ref.uid || "", cred,
      email: ref.email || cred?.email || "",
      senha: cred?.senha || "",
      detalhe: tipo === "aluno" ? (ref.turma || "Sem curso") : `${qtd} ${qtd === 1 ? "aluno vinculado" : "alunos vinculados"}`,
    };
  };
  return [
    ...(state.instAlunos || []).filter(a => a.situacao !== "cancelado" && (a.uid || !ehTurmaDeRecreacao(a.turma))).map(a => montar("aluno", a)),
    ...(state.gestaoResponsaveis || []).map(r => montar("responsavel", r)),
  ].map(p => ({ ...p, foraPadrao: !!p.uid && loginForaDoPadrao(p.tipo, p.ref.nome, p.email) }));
}

/* "Esqueci a senha": a secretaria digita a informação de segurança que a
   pessoa passou — o e-mail (de login ou o de contato do cadastro) ou o
   telefone — e só aparece quem bate EXATAMENTE com ela. */
function localizarPessoasParaSenha(consulta){
  const q = String(consulta || "").trim().toLowerCase();
  if(!q) return [];
  const digitos = q.replace(/\D/g, "");
  return pessoasDaAbaSenhas().filter(p => {
    if(q.includes("@")){
      return [p.email, p.ref.contato].filter(Boolean).map(s => String(s).trim().toLowerCase()).includes(q);
    }
    if(digitos.length >= 8){
      const tel = String(p.ref.contato || "").replace(/\D/g, "");
      return !!tel && (tel === digitos || tel.endsWith(digitos) || digitos.endsWith(tel));
    }
    return false;
  });
}

function mensagemDeAcessoDaPessoa(p){
  if(p.tipo === "responsavel"){
    const nomes = (state.instAlunos || []).filter(a => (p.ref.alunosIds || []).includes(a.id)).map(a => a.nome).join(" e ");
    return MENSAGEM_ACESSO.paraResponsavel(primeiroNome(p.ref.nome), nomes || "seu filho(a)", linkDoApp(), p.email, p.senha);
  }
  return MENSAGEM_ACESSO.paraAluno(primeiroNome(p.ref.nome), linkDoApp(), p.email, p.senha);
}

function senhasAcoesHtml(p, forcarVisivel){
  if(!p.uid) return `<span class="status-pill status-pill-aviso">Sem login</span>`;
  const u = escapeHtml(p.uid);
  if(!p.senha){
    const ocupado = state.senhasLoginPreparando === p.uid;
    return `<span class="status-pill status-pill-aviso">Senha não registrada</span>
      <button type="button" class="aniversario-btn" data-action="senhas-gerar" data-uid="${u}" ${state.senhasLoginPreparando ? "disabled" : ""}>${ocupado ? "Recriando…" : "Recriar login"}</button>`;
  }
  const visivel = forcarVisivel || !!(state.senhasLoginVisiveis || {})[p.uid];
  const enviado = p.ref.acessoEnviadoEm
    ? `<span class="status-pill" style="color:var(--green,#2E9E6B);background:rgba(46,158,107,.14);">Enviado ${escapeHtml(formatarDataBr(p.ref.acessoEnviadoEm))}</span>` : "";
  return `${enviado}
    <code style="font-family:ui-monospace,Menlo,monospace;font-size:14px;letter-spacing:.6px;color:var(--ink);min-width:62px;">${visivel ? escapeHtml(p.senha) : "••••••"}</code>
    ${forcarVisivel ? "" : `<button type="button" class="aniversario-btn" data-action="senhas-toggle" data-uid="${u}">${visivel ? "Ocultar" : "Mostrar"}</button>`}
    <button type="button" class="aniversario-btn" data-action="senhas-enviar" data-via="whatsapp" data-uid="${u}">WhatsApp</button>
    ${/@/.test(p.ref.contato || "") ? `<button type="button" class="aniversario-btn" data-action="senhas-enviar" data-via="email" data-uid="${u}">E-mail</button>` : ""}
    <button type="button" class="aniversario-btn" data-action="senhas-enviar" data-via="copiar" data-uid="${u}">Copiar mensagem</button>`;
}

function senhasEsqueciHtml(){
  const consulta = state.senhasLoginConsulta || "";
  let resultado = "";
  if(consulta){
    const achados = localizarPessoasParaSenha(consulta);
    resultado = achados.length === 0
      ? `<div class="aluno-modal-confirm" style="margin:12px 0 0;"><p>Não encontrei ninguém com “${escapeHtml(consulta)}”. Confira o e-mail (de login ou de contato) ou o telefone que a pessoa informou.</p></div>`
      : achados.map(p => `
        <div class="card" style="padding:12px 14px;margin:12px 0 0;border-left:3px solid var(--green,#2E9E6B);">
          <p style="margin:0;font-weight:600;color:var(--ink);">${escapeHtml(p.ref.nome)} <span style="font-weight:400;color:var(--slate);">· ${p.tipo === "aluno" ? "Aluno" : "Responsável"} · ${escapeHtml(p.detalhe)}</span></p>
          <p class="section-eyebrow" style="margin:2px 0 10px;">Login: <strong style="color:var(--ink);">${escapeHtml(p.email || "—")}</strong></p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">${senhasAcoesHtml(p, true)}</div>
        </div>`).join("");
  }
  return `
    <div class="card" style="padding:14px 16px;margin:12px 0;">
      <p style="margin:0 0 4px;font-weight:600;color:var(--ink);">${ICONS.shield} Esqueci a senha</p>
      <p class="section-eyebrow" style="margin:0 0 10px;">Peça à pessoa o e-mail dela (o de login ou o que está no cadastro) ou o telefone de contato, digite abaixo e reenvie a senha que já está guardada.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <input id="senhas-esqueci-input" class="teacher-text-input" style="flex:1;min-width:220px;margin:0;" placeholder="E-mail ou telefone informado pela pessoa" value="${escapeHtml(state.senhasLoginEsqueci || "")}" autocomplete="off" />
        <button type="button" class="teacher-primary-btn" style="margin:0;" data-action="senhas-localizar">Localizar</button>
        ${consulta ? `<button type="button" class="btn-secondary" data-action="senhas-limpar-busca">Limpar</button>` : ""}
      </div>
      ${resultado}
    </div>`;
}

function painelLiberarLista(liberada, pronto){
  if(liberada){
    return `
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:0 0 10px;align-items:center;">
        <span class="status-pill" style="color:var(--green,#2E9E6B);background:rgba(46,158,107,.14);">Lista completa liberada</span>
        <button type="button" class="btn-secondary" data-action="senhas-baixar-csv" ${pronto ? "" : "disabled"}>Baixar lista (planilha)</button>
        <button type="button" class="btn-secondary" data-action="senhas-copiar-lista" ${pronto ? "" : "disabled"}>Copiar lista</button>
        <button type="button" class="btn-secondary" data-action="senhas-ocultar-lista">Ocultar lista</button>
      </div>`;
  }
  if(state.senhasLoginPedindoSenha){
    const ocupado = state.senhasLoginVerificando;
    return `
      <div class="card" style="padding:14px 16px;margin:0 0 10px;">
        <p style="margin:0 0 4px;font-weight:600;color:var(--ink);">${ICONS.shield} Confirme sua senha</p>
        <p class="section-eyebrow" style="margin:0 0 10px;">Digite a senha que você usa para entrar no Educa+ para liberar a lista completa por ${SENHAS_LISTA_MINUTOS} minutos.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <input id="senhas-liberar-input" type="password" class="teacher-text-input" style="flex:1;min-width:220px;margin:0;" placeholder="Sua senha de login" autocomplete="current-password" />
          <button type="button" class="teacher-primary-btn" style="margin:0;" data-action="senhas-liberar-confirmar" ${ocupado ? "disabled" : ""}>${ocupado ? "Conferindo…" : "Liberar lista"}</button>
          <button type="button" class="btn-secondary" data-action="senhas-liberar-cancelar" ${ocupado ? "disabled" : ""}>Cancelar</button>
        </div>
        ${state.senhasLoginSenhaErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin:8px 0 0;">${escapeHtml(state.senhasLoginSenhaErro)}</p>` : ""}
      </div>`;
  }
  return `
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:0 0 10px;">
      <button type="button" class="btn-secondary" data-action="senhas-liberar-lista" ${pronto ? "" : "disabled"}>${ICONS.key} Mostrar lista completa</button>
    </div>`;
}

function senhasLoginView(school){
  const carregando = state.instAlunosCarregando || state.gestaoEquipeCarregando || state.senhasLoginCarregando;
  const pronto = credenciaisCarregadas();
  const grupo = state.senhasLoginGrupo || "todos";
  const busca = (state.senhasLoginBusca || "").trim().toLowerCase();
  const todas = pessoasDaAbaSenhas();
  const semLogin = todas.filter(p => !p.uid);
  const semSenha = todas.filter(p => p.uid && !p.senha);
  const foraPadrao = todas.filter(p => p.foraPadrao);
  const alvoLista = state.senhasLoteAlvo === "padrao" ? foraPadrao : semSenha;

  const contagem = {
    todos: todas.length,
    alunos: todas.filter(p => p.tipo === "aluno").length,
    responsaveis: todas.filter(p => p.tipo === "responsavel").length,
    semlogin: semLogin.length,
    semsenha: pronto ? semSenha.length : 0,
    foradopadrao: foraPadrao.length,
  };
  const filtros = [
    { key: "todos", label: "Todos" }, { key: "alunos", label: "Alunos" },
    { key: "responsaveis", label: "Responsáveis" }, { key: "semlogin", label: "Sem login" },
    { key: "semsenha", label: "Senha não registrada" }, { key: "foradopadrao", label: "Login fora do padrão" },
  ];
  const filtroHtml = `<div class="acesso-filtros">${filtros.map(f => `
    <button type="button" class="acesso-filtro ${grupo === f.key ? "active" : ""}" data-action="senhas-set-grupo" data-key="${f.key}">${f.label}${contagem[f.key] ? ` <span class="acesso-filtro-count">${contagem[f.key]}</span>` : ""}</button>`).join("")}</div>`;

  const liberada = senhasListaLiberada();
  const mostrarLista = liberada || busca.length >= 2;
  const lista = (!mostrarLista ? [] : todas)
    .filter(p => grupo === "todos" || (grupo === "alunos" && p.tipo === "aluno") || (grupo === "responsaveis" && p.tipo === "responsavel")
      || (grupo === "semlogin" && !p.uid) || (grupo === "semsenha" && p.uid && !p.senha) || (grupo === "foradopadrao" && p.foraPadrao))
    .filter(p => !busca || (p.ref.nome || "").toLowerCase().includes(busca) || (p.email || "").toLowerCase().includes(busca))
    .sort((a, b) => (a.ref.nome || "").localeCompare(b.ref.nome || "", "pt-BR"));

  let linhas;
  if(carregando && !pronto) linhas = `<div style="padding:20px;font-size:14px;color:var(--slate);">Carregando pessoas e senhas da unidade…</div>`;
  else if(!pronto) linhas = `<div style="padding:20px;font-size:14px;color:var(--slate);">As senhas ainda não foram carregadas. <button type="button" class="btn-secondary" data-action="senhas-recarregar">Tentar de novo</button></div>`;
  else if(!mostrarLista) linhas = `<div style="padding:20px;font-size:14px;color:var(--slate);">${ICONS.shield} A lista está oculta por segurança. Digite pelo menos 2 letras do nome (ou e-mail) acima para localizar uma pessoa, ou toque em “Mostrar lista completa” e confirme sua senha.</div>`;
  else if(lista.length === 0) linhas = `<div style="padding:20px;font-size:14px;color:var(--slate);">Ninguém encontrado nesta lista.</div>`;
  else linhas = lista.map(p => `
    <div class="row aluno-row pessoa-row" style="cursor:default;flex-wrap:wrap;">
      <span class="pessoa-info" style="flex:1;min-width:190px;">
        <span class="pessoa-nome">${escapeHtml(p.ref.nome)}</span>
        <span class="pessoa-sub">${p.tipo === "aluno" ? "Aluno" : "Responsável"} · ${escapeHtml(p.detalhe)}${p.email ? ` · ${escapeHtml(p.email)}` : ""}${p.foraPadrao ? ` · <strong style="color:var(--red,#C4544A);">fora do padrão</strong>` : ""}</span>
      </span>
      <span class="pessoa-meta" style="gap:6px;flex-wrap:wrap;justify-content:flex-end;">${senhasAcoesHtml(p, false)}</span>
    </div>`).join("");

  /* painel: registrar senha de quem já tem login mas não tem senha guardada */
  let painelRegistro = "";
  const r = state.senhasLoteResultado;
  if(state.senhasLoteRodando){
    painelRegistro = `<p class="section-eyebrow" style="margin:0 0 10px;">Gerando senhas… ${escapeHtml(state.senhasLoteProgresso)} Não feche esta tela.</p>`;
  } else if(state.senhasLoteConfirmando){
    painelRegistro = `
      <div class="aluno-modal-confirm" style="margin:0 0 12px;">
        <p>Vou <strong>recriar o login e a senha</strong> de ${alvoLista.length} ${alvoLista.length === 1 ? "pessoa" : "pessoas"} ${state.senhasLoteAlvo === "padrao" ? "com login fora do padrão (nome.sobrenome@alunoeduca.app ou @responsaveleduca.app)" : "que já têm acesso"}: cada uma ganha um e-mail de login no padrão e uma senha nova, guardados aqui. O login e a senha antigos deixam de funcionar, e a ficha pessoal que o próprio responsável preencheu no app é perdida (a do aluno, feita pela secretaria, continua). Depois é só enviar o acesso novo de cada um.</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button type="button" class="teacher-primary-btn" style="margin:0;" data-action="senhas-registrar-lote-confirmar">Sim, recriar logins</button>
          <button type="button" class="btn-secondary" data-action="senhas-registrar-lote-cancelar">Cancelar</button>
        </div>
      </div>`;
  } else if(pronto && semSenha.length > 0){
    painelRegistro = `
      <div style="margin:0 0 12px;">
        <p class="section-eyebrow" style="margin:0 0 8px;">${semSenha.length} ${semSenha.length === 1 ? "pessoa tem" : "pessoas têm"} login, mas a senha não está guardada aqui (acesso criado antes desta aba). Recrie o login deles para a senha ficar guardada.</p>
        <button type="button" class="teacher-primary-btn" style="margin:0;" data-action="senhas-registrar-lote">Recriar login e senha de todos (${semSenha.length})</button>
      </div>`;
  }
  let painelPadrao = "";
  if(pronto && !state.senhasLoteRodando && !state.senhasLoteConfirmando && foraPadrao.length > 0){
    painelPadrao = `
      <div style="margin:0 0 12px;">
        <p class="section-eyebrow" style="margin:0 0 8px;">${foraPadrao.length} ${foraPadrao.length === 1 ? "login está" : "logins estão"} fora do padrão (nome.sobrenome@alunoeduca.app para alunos e @responsaveleduca.app para responsáveis). Toque em “Login fora do padrão” para ver quem são.</p>
        <button type="button" class="teacher-primary-btn" style="margin:0;" data-action="senhas-padronizar-lote">Padronizar logins (${foraPadrao.length})</button>
      </div>`;
  }
  if(r){
    painelRegistro = `
      <div class="card" style="padding:12px 16px;margin:0 0 12px;border-left:3px solid var(--green,#2E9E6B);">
        <p style="margin:0;font-weight:600;color:var(--ink);">${r.ok} ${r.ok === 1 ? "login recriado" : "logins recriados"}${r.falhas.length ? ` · ${r.falhas.length} com problema` : ""}</p>
        ${r.interrompido ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin:6px 0 0;">Parei no primeiro erro, nenhuma senha foi trocada: ${escapeHtml(r.interrompido)}</p>` : ""}
        ${r.falhas.length ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin:6px 0 0;">Não deu certo para: ${r.falhas.map(f => `${escapeHtml(f.nome)} (${escapeHtml(f.motivo)})`).join("; ")}. Use “Recriar login” na linha da pessoa.</p>` : ""}
        ${(r.semLimpeza || []).length ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin:6px 0 0;">O login antigo ainda tem perfil para: ${r.semLimpeza.map(escapeHtml).join(", ")}. Apague em Gestão > Senhas &amp; acessos.</p>` : ""}
        <button type="button" class="btn-secondary" style="margin-top:10px;" data-action="senhas-fechar-resultado-lote">Fechar</button>
      </div>` + painelRegistro;
  }

  const aviso = state.senhasLoginMsg
    ? `<p class="${state.senhasLoginMsg.tipo === "erro" ? "teacher-error" : "teacher-success"}" style="${state.senhasLoginMsg.tipo === "erro" ? "color:var(--red,#C4544A);font-size:12.5px;" : ""}margin:8px 0;">${escapeHtml(state.senhasLoginMsg.texto)}</p>` : "";

  return `
    <div class="screen-layout screen-layout-senhas">
      <header class="screen-intro"><div><span class="screen-kicker">Acesso à plataforma</span><h2 class="section-title">Senhas e login</h2>
      <p class="section-eyebrow">${escapeHtml(school.nome)} · busque pelo nome para ver o login e a senha de um aluno ou responsável. A senha é gerada uma vez, fica guardada aqui e a família não precisa trocá-la.</p></div></header>
    <div class="management-card management-card-wide">
      ${senhasEsqueciHtml()}
      ${aviso}
      ${state.senhasLoginErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin:8px 0;">${escapeHtml(state.senhasLoginErro)}</p>` : ""}
      ${painelRegistro}
      ${painelPadrao}
      ${painelGerarLoginsEmLote(semLogin.length, carregando)}
      ${filtroHtml}
      <div class="search-wrap" style="margin:10px 0 8px;">
        ${ICONS.search}
        <input class="search-input" id="senhas-busca" placeholder="Buscar por nome ou e-mail" value="${escapeHtml(state.senhasLoginBusca || "")}" />
      </div>
      ${painelLiberarLista(liberada, pronto)}
      <div class="card flush">${linhas}</div>
      <p class="section-eyebrow" style="margin-top:10px;">Visível só para a equipe administrativa. Professores e equipe continuam em Gestão &gt; Senhas &amp; acessos.</p>
    </div></div>`;
}

/* Quem está sem login de verdade: alunos (menos os só de Recreação, que
   não têm login por regra) e responsáveis sem uid. Professor sempre tem. */
function pessoasSemLogin(){
  const alunos = (state.instAlunos || [])
    .filter(a => a.situacao !== "cancelado" && !a.uid && !ehTurmaDeRecreacao(a.turma))
    .map(a => ({ tipo: "aluno", ref: a }));
  const resps = (state.gestaoResponsaveis || [])
    .filter(r => !r.uid)
    .map(r => ({ tipo: "responsavel", ref: r }));
  return [...alunos, ...resps];
}

function painelGerarLoginsEmLote(qtdVisivel, carregando){
  const total = pessoasSemLogin().length;
  const res = state.geracaoLoteResultado;

  let painelResultado = "";
  if(res){
    const linhasOk = res.criados.map(c => `
      <tr><td>${escapeHtml(c.nome)}</td><td>${escapeHtml(c.tipo === "aluno" ? "Aluno" : "Responsável")}</td><td>${escapeHtml(c.email)}</td><td><strong>${escapeHtml(c.senha)}</strong></td></tr>`).join("");
    painelResultado = `
      <div class="card" style="padding:14px 16px;margin:0 0 12px;border-left:3px solid var(--green,#2E9E6B);">
        <p style="margin:0 0 4px;font-weight:600;color:var(--ink);">${res.criados.length} ${res.criados.length === 1 ? "login criado" : "logins criados"}${res.falhas.length ? ` · ${res.falhas.length} com problema` : ""}</p>
        <p class="section-eyebrow" style="margin:0 0 8px;">As senhas ficam guardadas na aba Senhas e login, onde você pode enviar ou consultar quando quiser.</p>
        ${res.criados.length ? `<div style="overflow-x:auto;"><table style="width:100%;font-size:13px;border-collapse:collapse;">
          <thead><tr style="text-align:left;color:var(--slate);"><th>Nome</th><th>Tipo</th><th>Login</th><th>Senha</th></tr></thead>
          <tbody>${linhasOk}</tbody></table></div>` : ""}
        ${res.falhas.length ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin:8px 0 0;">Não deu certo para: ${res.falhas.map(f => `${escapeHtml(f.nome)} (${escapeHtml(f.motivo)})`).join("; ")}. Abra a pessoa na lista e tente de novo.</p>` : ""}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
          ${res.criados.length ? `<button type="button" class="teacher-primary-btn" style="margin:0;" data-action="copiar-logins-lote">Copiar lista</button>` : ""}
          <button type="button" class="btn-secondary" data-action="fechar-resultado-lote">Fechar</button>
        </div>
      </div>`;
  }

  let acao = "";
  if(state.geracaoLoteRodando){
    acao = `<p class="section-eyebrow" style="margin:0 0 10px;">Gerando logins… ${escapeHtml(state.geracaoLoteProgresso)} Não feche esta tela.</p>`;
  } else if(state.geracaoLoteConfirmando){
    acao = `
      <div class="aluno-modal-confirm" style="margin:0 0 12px;">
        <p>Vou criar login e senha provisória para ${total} ${total === 1 ? "pessoa" : "pessoas"} (alunos e responsáveis sem acesso; alunos só de Recreação ficam de fora). Depois mostro a lista para você repassar às famílias.</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button type="button" class="teacher-primary-btn" style="margin:0;" data-action="confirmar-gerar-logins-lote">Sim, gerar logins</button>
          <button type="button" class="btn-secondary" data-action="cancelar-gerar-logins-lote">Cancelar</button>
        </div>
      </div>`;
  } else if(!carregando && total > 0){
    acao = `
      <div style="margin:0 0 12px;">
        <p class="section-eyebrow" style="margin:0 0 8px;">${total} ${total === 1 ? "pessoa está" : "pessoas estão"} sem login (alunos só de Recreação não contam). Toque numa pessoa para criar o acesso dela, ou gere todos de uma vez.</p>
        <button type="button" class="teacher-primary-btn" style="margin:0;" data-action="gerar-logins-lote">Gerar login de todos (${total})</button>
      </div>`;
  } else if(!carregando && !res){
    acao = `<p class="section-eyebrow" style="margin:0 0 10px;">Todo mundo que precisa de login já tem. 🎉</p>`;
  }
  return `${painelResultado}${acao}`;
}

/* Cria o login de um aluno que já existe (cadastro sem acesso). Mesmo
   caminho do cadastro novo: Auth no app secundário + usuarios/{uid} +
   uid/e-mail gravados no próprio aluno. */
async function criarLoginParaAluno(aluno, emails, senha){
  const { cred, email: emailFinal } = await criarLoginComAlternativas(emails, senha);
  const uid = cred.user.uid;
  try {
    await setDoc(doc(db, "usuarios", uid), { role: "aluno", nome: aluno.nome, email: emailFinal, alunoId: aluno.id });
    await updateDoc(doc(db, "alunos", aluno.id), { uid, email: emailFinal });
    await guardarCredencial({ uid, tipo: "aluno", nome: aluno.nome, email: emailFinal, senha, escolaId: state.escolaSelecionadaId, docId: aluno.id });
    return { uid, email: emailFinal };
  } catch(err){
    try { await cred.user.delete(); } catch(_e){ /* ignora */ }
    throw err;
  } finally {
    try { await signOut(secondaryAuth); } catch(_e){ /* ignora */ }
  }
}

/* Versão do responsável que aceita lista de e-mails alternativos. */
async function criarLoginParaResponsavelComAlternativas(responsavel, emails, senha){
  const { cred, email: emailFinal } = await criarLoginComAlternativas(emails, senha);
  const uid = cred.user.uid;
  try {
    await setDoc(doc(db, "usuarios", uid), {
      role: "responsavel", nome: responsavel.nome, email: emailFinal,
      alunosIds: responsavel.alunosIds || [],
      escolaId: state.escolaSelecionadaId,
    });
    await updateDoc(doc(db, "responsaveis", responsavel.id), { uid, email: emailFinal });
    await guardarCredencial({ uid, tipo: "responsavel", nome: responsavel.nome, email: emailFinal, senha, escolaId: state.escolaSelecionadaId, docId: responsavel.id });
    return { uid, email: emailFinal };
  } catch(err){
    try { await cred.user.delete(); } catch(_e){ /* ignora */ }
    throw err;
  } finally {
    try { await signOut(secondaryAuth); } catch(_e){ /* ignora */ }
  }
}

/* Quem ainda não entrou no app: alunos ativos (menos Recreação) e responsáveis
   que ou não têm login ainda, ou têm login mas nunca entraram. Só dá pra saber
   quem já entrou depois de conferir (carregarStatusAcessos). Quem entrou sai
   da lista sozinho. */
function pessoasAguardandoAcesso(){
  const st = state.acessoStatus || {};
  const conferiu = !!state.acessoStatusCarregadoEm;
  const lista = [];
  const classificar = (tipo, ref) => {
    let situacao;
    if(!ref.uid) situacao = "semlogin";
    else if(!conferiu || st[ref.uid]?.entrou) return;          // não sei ainda, ou já entrou
    else situacao = ref.acessoEnviadoEm ? "enviado" : "naoenviado";
    lista.push({ tipo, ref, situacao });
  };
  (state.instAlunos || [])
    .filter(a => a.situacao === "ativo" && !ehTurmaDeRecreacao(a.turma))
    .forEach(a => classificar("aluno", a));
  (state.gestaoResponsaveis || []).forEach(r => classificar("responsavel", r));
  return lista;
}

/* Pergunta ao backend quem já entrou (lê o Firebase Authentication). */
async function carregarStatusAcessos(){
  const uids = [
    ...(state.instAlunos || []).filter(a => a.uid).map(a => a.uid),
    ...(state.gestaoResponsaveis || []).filter(r => r.uid).map(r => r.uid),
  ];
  state.acessoStatusErro = "";
  if(uids.length === 0){
    state.acessoStatus = {};
    state.acessoStatusCarregadoEm = Date.now();
    render();
    return;
  }
  state.acessoStatusCarregando = true;
  render();
  try{
    const r = await chamarFuncaoAdmin("statusAcessoUsuarios", { uids });
    state.acessoStatus = r?.status || {};
    state.acessoStatusCarregadoEm = Date.now();
  } catch(err){
    const code = err?.code || "";
    state.acessoStatusErro = (code === "functions/not-found" || code === "functions/unavailable" || code === "functions/internal")
      ? "Não consegui conferir quem já entrou: publique a Cloud Function statusAcessoUsuarios (pasta functions) e tente de novo."
      : mensagemErroAdmin(err);
  } finally {
    state.acessoStatusCarregando = false;
    render();
  }
}

/* Guarda no cadastro que o login/senha foi enviado, pra lista mostrar
   "Enviado em dd/mm" em vez de perder esse registro. */
async function marcarAcessoEnviado(ag){
  if(!ag?.docId || (ag.tipo !== "aluno" && ag.tipo !== "responsavel")) return;
  const hoje = dataDeHojeISO();
  try{
    await updateDoc(doc(db, ag.tipo === "aluno" ? "alunos" : "responsaveis", ag.docId), { acessoEnviadoEm: hoje });
    const item = (ag.tipo === "aluno" ? state.instAlunos : state.gestaoResponsaveis || []);
    const achado = (item || []).find(x => x.id === ag.docId);
    if(achado) achado.acessoEnviadoEm = hoje;
  } catch(err){
    console.error("Não consegui registrar o envio do acesso", err);
  }
  render();
}

/* Aviso com login + senha provisória e os botões de envio. Usado ao criar
   um cadastro e ao gerar uma nova senha na lista "Aguardando 1º acesso". */
function painelAcessoGeradoHtml(){
  const ag = state.acessoGerado;
  if(!ag) return "";
  return `
      <div class="card" style="padding:14px 16px;margin:0 0 14px;border-left:3px solid var(--green,#2E9E6B);">
        <p style="margin:0 0 4px;font-weight:600;color:var(--ink);">${escapeHtml(ag.titulo || `Acesso de ${ag.nome} criado`)}</p>
        <p class="section-eyebrow" style="margin:0 0 10px;">Login: <strong style="color:var(--ink);">${escapeHtml(ag.email)}</strong> · Senha provisória: <strong style="color:var(--ink);">${escapeHtml(ag.senha)}</strong><br>A senha fica guardada na aba Senhas e login.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="teacher-primary-btn" style="margin:0;" data-action="enviar-acesso-gerado" data-via="whatsapp">${telefoneValido(ag.contato) ? "Enviar por WhatsApp" : "Enviar por WhatsApp (escolher contato)"}</button>
          ${/@/.test(ag.contato || "") ? `<button type="button" class="btn-secondary" data-action="enviar-acesso-gerado" data-via="email">Enviar por e-mail</button>` : ""}
          <button type="button" class="btn-secondary" data-action="enviar-acesso-gerado" data-via="copiar">Copiar mensagem</button>
          <button type="button" class="btn-secondary" data-action="fechar-acesso-gerado">Fechar</button>
        </div>
        ${!telefoneValido(ag.contato) ? `<p class="section-eyebrow" style="margin:8px 0 0;">Sem WhatsApp no cadastro: o botão abre o WhatsApp com a mensagem pronta e você escolhe o contato.</p>` : ""}
      </div>`;
}

function gestaoAcessosView(){
  const busca = (state.gestaoAcessosBusca || "").trim().toLowerCase();
  const grupo = state.gestaoAcessosGrupo || "todos";

  const filtros = [
    { key: "todos", label: "Todos" },
    { key: "alunos", label: "Alunos" },
    { key: "professores", label: "Professores" },
    { key: "responsaveis", label: "Responsáveis" },
    { key: "semlogin", label: "Sem login" },
  ];
  const contagem = {
    alunos: (state.instAlunos || []).length,
    professores: (state.gestaoProfessores || []).length,
    responsaveis: (state.gestaoResponsaveis || []).length,
  };
  contagem.todos = contagem.alunos + contagem.professores + contagem.responsaveis;
  contagem.semlogin = pessoasSemLogin().length;
  const filtroHtml = `<div class="acesso-filtros">${filtros.map(f => `
    <button type="button" class="acesso-filtro ${grupo === f.key ? "active" : ""}" data-action="set-acessos-grupo" data-key="${f.key}">${f.label}${contagem[f.key] ? ` <span class="acesso-filtro-count">${contagem[f.key]}</span>` : ""}</button>`).join("")}</div>`;

  const carregando = state.instAlunosCarregando || state.gestaoEquipeCarregando;

  // Monta uma lista única, com o tipo de cada pessoa junto, pra poder
  // buscar por nome sem se importar com a aba em que ela "mora".
  const pessoas = [];
  if(grupo === "todos" || grupo === "alunos" || grupo === "semlogin"){
    (state.instAlunos || []).filter(a => a.situacao !== "cancelado").forEach(a => pessoas.push({
      tipo: "aluno", docId: a.id, uid: a.uid || null,
      nome: a.nome, detalhe: a.turma || "Sem curso", email: a.email || "",
      semLoginNormal: !a.uid && ehTurmaDeRecreacao(a.turma),
    }));
  }
  if(grupo === "todos" || grupo === "professores"){
    (state.gestaoProfessores || []).forEach(p => pessoas.push({
      tipo: "professor", docId: p.id, uid: p.id,
      nome: p.nome, detalhe: (p.disciplinas || []).join(", ") || "Sem disciplina", email: p.email || "",
    }));
  }
  if(grupo === "todos" || grupo === "responsaveis" || grupo === "semlogin"){
    (state.gestaoResponsaveis || []).forEach(r => pessoas.push({
      tipo: "responsavel", docId: r.id, uid: r.uid || null,
      nome: r.nome,
      detalhe: `${(r.alunosIds || []).length} ${(r.alunosIds || []).length === 1 ? "aluno vinculado" : "alunos vinculados"}`,
      email: r.email || "",
    }));
  }

  const rotuloTipo = { aluno: "Aluno", professor: "Professor", responsavel: "Responsável" };
  const filtradas = pessoas
    .filter(p => grupo !== "semlogin" || (!p.uid && !p.semLoginNormal))
    .filter(p => !busca || p.nome.toLowerCase().includes(busca) || (p.email || "").toLowerCase().includes(busca))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  let linhas;
  if(carregando){
    linhas = `<div style="padding:20px;font-size:14px;color:var(--slate);">Carregando pessoas da unidade…</div>`;
  } else if(filtradas.length === 0){
    linhas = `<div style="padding:20px;font-size:14px;color:var(--slate);">Ninguém encontrado com esse nome nesta unidade.</div>`;
  } else {
    linhas = filtradas.map(p => `
      <button type="button" class="row aluno-row" data-action="abrir-acesso-usuario"
        data-tipo="${escapeHtml(p.tipo)}" data-id="${escapeHtml(p.docId)}" data-uid="${escapeHtml(p.uid || "")}"
        data-nome="${escapeHtml(p.nome)}" data-email="${escapeHtml(p.email)}">
        <span style="display:flex;flex-direction:column;align-items:flex-start;gap:2px;">
          <span style="font-size:14.5px;color:var(--ink);font-weight:500;">${escapeHtml(p.nome)}</span>
          <span style="font-size:12.5px;color:var(--slate);">${escapeHtml(rotuloTipo[p.tipo])} · ${escapeHtml(p.detalhe)}</span>
        </span>
        <span style="font-size:12.5px;color:var(--slate);display:flex;align-items:center;gap:8px;">
          ${p.uid ? "Tem login" : (p.semLoginNormal ? "Recreação (sem login)" : "Sem login")} ${ICONS.chevronRight}
        </span>
      </button>`).join("");
  }

  return `
    <div class="management-card management-card-wide">
      <h3>Senhas & acessos</h3>
      <p>Toque numa pessoa para trocar a senha, reenviar o link de acesso ou excluir o cadastro dela.</p>
      ${filtroHtml}
      <div class="search-wrap" style="margin:10px 0 12px;">
        ${ICONS.search}
        <input class="search-input" id="gestao-acessos-busca" placeholder="Buscar por nome ou e-mail" value="${escapeHtml(state.gestaoAcessosBusca)}" />
      </div>
      ${grupo === "semlogin" ? painelGerarLoginsEmLote(filtradas.length, carregando) : ""}
      <div class="card flush">${linhas}</div>
      ${state.gestaoEquipeErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:10px;">${escapeHtml(state.gestaoEquipeErro)}</p>` : ""}
      <p class="section-eyebrow" style="margin-top:10px;">A equipe administrativa troca a própria senha em "Meu perfil".</p>
    </div>`;
}

/* Modal "Gerenciar acesso": as três coisas que a secretaria precisa
   resolver sozinha — mandar o link de redefinição, definir uma senha na
   hora (quando a pessoa não tem e-mail de verdade, o caso mais comum
   com aluno) e excluir o cadastro. */
function acessoUsuarioModal(){
  if(!state.acessoModalAberto) return "";

  const rotuloTipo = { aluno: "Aluno", professor: "Professor", responsavel: "Responsável" };
  const temLogin = !!state.acessoUid;
  const podeExcluir = state.acessoTipo !== "aluno" || !!(state.instAlunos || []).find(a => a.id === state.acessoDocId);

  const alunoDoModal = state.acessoTipo === "aluno"
    ? (state.instAlunos || []).find(a => a.id === state.acessoDocId)
    : null;
  const alunoRecreacaoSemLogin = !!alunoDoModal && !temLogin && ehTurmaDeRecreacao(alunoDoModal.turma);

  const blocoSemLogin = alunoRecreacaoSemLogin ? `
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Sem login (Recreação)</h3>
        <p class="section-eyebrow" style="margin:0;">Aluno só de Recreação não tem login próprio: quem acessa o app é o responsável. Se precisar de acesso, confira o cadastro do responsável vinculado.</p>
      </div>` : `
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Criar acesso</h3>
        <p class="section-eyebrow" style="margin:0 0 8px;">Esta pessoa ainda não tem login. Defina um e-mail e uma senha para ela entrar no app.</p>
        <input id="acesso-email" type="email" class="teacher-text-input" placeholder="E-mail de acesso" value="${escapeHtml(state.acessoEmail)}" />
        <input id="acesso-nova-senha" type="text" class="teacher-text-input" style="margin-top:8px;" placeholder="Senha (mín. 6 caracteres)" value="${escapeHtml(state.acessoSenhaSugerida || "")}" />
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
          <button type="button" class="btn-secondary" data-action="gerar-senha-acesso">Gerar outra senha</button>
          ${state.acessoTipo === "aluno" || state.acessoTipo === "responsavel" ? `<button type="button" class="btn-secondary" data-action="gerar-login-e-senha-acesso">Gerar outro login e senha</button>` : ""}
        </div>
        <button type="button" class="teacher-primary-btn" data-action="criar-login-acesso" ${state.acessoCriandoLogin ? "disabled" : ""}>${state.acessoCriandoLogin ? "Criando…" : "Criar acesso"}</button>
      </div>`;

  const blocoComLogin = `
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Trocar senha</h3>
        ${state.acessoEmail ? `<p class="section-eyebrow" style="margin:0 0 8px;">Login: <strong style="color:var(--ink);">${escapeHtml(state.acessoEmail)}</strong></p>` : ""}
        <input id="acesso-nova-senha" type="text" class="teacher-text-input" placeholder="Nova senha (mín. 6 caracteres)" />
        <button type="button" class="btn-secondary" style="margin:8px 0 0;" data-action="gerar-senha-acesso">Gerar outra senha</button>
        <button type="button" class="teacher-primary-btn" data-action="definir-senha-acesso" ${state.acessoDefinindoSenha ? "disabled" : ""}>${state.acessoDefinindoSenha ? "Salvando…" : "Salvar nova senha"}</button>
        <p class="section-eyebrow" style="margin-top:8px;">Combine a nova senha com a pessoa por fora — ela já entra com ela no próximo login.</p>
      </div>`;

  const blocoExcluir = state.acessoConfirmandoExclusao ? `
      <div class="aluno-modal-confirm">
        <p>Tem certeza? Isso apaga o cadastro${temLogin ? " e o acesso" : ""} de ${escapeHtml(state.acessoNome)} nesta unidade e não pode ser desfeito.</p>
        ${(() => {
          if(state.acessoTipo !== "professor") return "";
          const qtd = (state.instTurmas || []).filter(t => t.professorId === state.acessoDocId).length;
          return qtd ? `<p style="color:var(--red,#C4544A);">Este professor ainda tem ${qtd} turma${qtd === 1 ? "" : "s"} nesta unidade, que ${qtd === 1 ? "será excluída" : "serão excluídas"} junto. Para manter as turmas e as chamadas, cancele e use <strong>Transferir</strong> na aba Professores antes.</p>` : "";
        })()}
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button type="button" class="btn-danger" data-action="confirmar-exclusao-acesso" ${state.acessoExcluindo ? "disabled" : ""}>${state.acessoExcluindo ? "Excluindo…" : `${ICONS.trash} Sim, excluir`}</button>
          <button type="button" class="btn-secondary" data-action="cancelar-exclusao-acesso" ${state.acessoExcluindo ? "disabled" : ""}>Cancelar</button>
        </div>
      </div>` : `
      <button type="button" class="btn-danger" data-action="iniciar-exclusao-acesso">${ICONS.trash} Excluir ${escapeHtml((rotuloTipo[state.acessoTipo] || "usuário").toLowerCase())}</button>`;

  return `
  <div class="aluno-modal-backdrop" data-action="fechar-acesso-modal">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Gerenciar acesso" data-action="noop">
      <div class="aluno-modal-head">
        <div>
          <h2>${escapeHtml(state.acessoNome)}</h2>
          <p class="section-eyebrow" style="margin:2px 0 0;">${escapeHtml(rotuloTipo[state.acessoTipo] || "")} · ${temLogin ? "com login" : "sem login"}</p>
        </div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="fechar-acesso-modal" aria-label="Fechar">${ICONS.close}</button>
      </div>

      ${temLogin ? blocoComLogin : blocoSemLogin}

      ${state.acessoErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin:4px 0;">${escapeHtml(state.acessoErro)}</p>` : ""}
      ${state.acessoMensagem ? `<p class="teacher-success" style="margin:4px 0;">${escapeHtml(state.acessoMensagem)}</p>` : ""}

      ${podeExcluir ? `<div class="aluno-modal-section aluno-modal-danger">${blocoExcluir}</div>` : ""}
    </div>
  </div>`;
}

/* Aba "Contratos" — dois avisos:
   1) contratos aguardando assinatura. Os que têm PDF salvo no sistema já
      saem prontos pra ver, mandar pelo WhatsApp e marcar como assinado,
      um por um (o aluno pode ter mais de um). Os que foram só marcados
      como pendentes, sem PDF, continuam no fluxo antigo (escolher o PDF
      de novo) e ganham o botão "Salvar no sistema".
   2) alunos que ainda não têm nenhum contrato guardado no sistema — pede
      pra anexar, pra ficar salvo e visível aos responsáveis. */
function linhaPendenteSemArquivo(a){
  const destino = destinoDoContratoDoAluno(a);
  const arquivo = state.contratoArquivosEnvio[a.id];
  const msg = state.contratoEnvioMsg[a.id];
  const enviado = a.contratoEnviadoEm ? `Enviado em ${a.contratoEnviadoEm.split("-").reverse().join("/")}` : "Ainda não enviado";
  return `
      <div class="pendente-contrato-item">
        <div class="pendente-contrato-info">
          <strong>${escapeHtml(a.nome)}</strong>
          <span>${destino.numero ? `Enviar para ${escapeHtml(destino.nome)}` : `Sem WhatsApp cadastrado (${escapeHtml(destino.nome)})`} · ${enviado}</span>
          <span class="pendente-contrato-msg">O PDF deste contrato não está salvo no sistema.</span>
          ${msg ? `<span class="pendente-contrato-msg">${escapeHtml(msg)}</span>` : ""}
        </div>
        <div class="pendente-contrato-acoes">
          <label class="pendente-contrato-anexar">
            ${ICONS.upload} <span>${arquivo ? escapeHtml(arquivo.name) : "Escolher PDF"}</span>
            <input type="file" accept="application/pdf" data-contrato-envio="${a.id}" style="display:none;" />
          </label>
          <button type="button" class="aniversario-btn" data-action="contrato-pendente-salvar" data-aluno="${a.id}" ${arquivo ? "" : "disabled"}>Salvar no sistema</button>
          <button type="button" class="aniversario-btn" data-action="contrato-pendente-enviar" data-aluno="${a.id}" ${arquivo ? "" : "disabled"}>Enviar no WhatsApp</button>
          <button type="button" class="pendente-contrato-assinado" data-action="contrato-pendente-assinado" data-aluno="${a.id}">Marcar como assinado</button>
        </div>
      </div>`;
}

function contratosPendentesCard(){
  if(state.instAlunosCarregando || state.gestaoEquipeCarregando || state.contratosInst.carregando){
    return `<div class="management-card management-card-wide" style="max-width:none;"><h3>Aguardando assinatura</h3><p>Carregando…</p></div>`;
  }
  const c = state.contratosInst;
  const alunos = state.instAlunos || [];
  const salvos = c.carregado ? c.itens : [];
  let html = "";

  if(c.erro){
    html += `<div class="management-card management-card-wide" style="max-width:none;"><h3>Contratos salvos</h3><p class="teacher-error" style="color:var(--red);">${escapeHtml(c.erro)}</p></div>`;
  }

  // 1) aguardando assinatura
  const linhas = [];
  alunos
    .filter(a => a.contratoStatus === "pendente" || salvos.some(m => m.alunoId === a.id && m.status === "pendente"))
    .sort((a, b) => a.nome.localeCompare(b.nome))
    .forEach(a => {
      const pend = ordenarContratos(salvos.filter(m => m.alunoId === a.id && m.status === "pendente"));
      if(pend.length) pend.forEach(m => linhas.push(contratoItemHtml(m, { nomeAluno: a.nome })));
      else linhas.push(linhaPendenteSemArquivo(a));
    });
  if(linhas.length){
    html += `
    <div class="management-card management-card-wide" style="max-width:none;">
      <h3>Aguardando assinatura (${linhas.length})</h3>
      <p>Abra o contrato, envie pelo WhatsApp e, quando voltar assinado, marque como assinado. Se o aluno tiver mais de um contrato, cada um aparece separado.</p>
      <div class="pendente-contrato-lista">${linhas.join("")}</div>
    </div>`;
  }

  // 2) sem contrato salvo
  if(c.carregado){
    const semArquivo = alunos
      .filter(a => a.situacao !== "cancelado" && !salvos.some(m => m.alunoId === a.id))
      .sort((a, b) => a.nome.localeCompare(b.nome));
    if(semArquivo.length){
      const mostrar = semArquivo.slice(0, 12).map(a => `
        <div class="pendente-contrato-item">
          <div class="pendente-contrato-info">
            <strong>${escapeHtml(a.nome)}</strong>
            <span>${escapeHtml(a.turma || "Sem turma")}${a.contratoStatus ? ` · registrado como ${a.contratoStatus === "assinado" ? "assinado" : "aguardando assinatura"}` : " · sem contrato registrado"}</span>
          </div>
          <div class="pendente-contrato-acoes">
            <button type="button" class="aniversario-btn" data-action="abrir-aluno" data-id="${escapeHtml(a.id)}">${ICONS.upload} Anexar contrato</button>
          </div>
        </div>`).join("");
      html += `
    <div class="management-card management-card-wide" style="max-width:none;">
      <h3>Sem contrato salvo no sistema (${semArquivo.length})</h3>
      <p>Estes alunos ainda não têm o PDF do contrato guardado. Abra a ficha e anexe o arquivo — assim ele fica salvo e os responsáveis conseguem ver no app.</p>
      <div class="pendente-contrato-lista">${mostrar}</div>
      ${semArquivo.length > 12 ? `<p class="section-eyebrow" style="margin-top:10px;">+ ${semArquivo.length - 12} outros alunos. Conforme você anexa, a lista diminui.</p>` : ""}
    </div>`;
    }
  }
  return html;
}

/* Aba "Contratos", dividida em sub-abas:
     gerar       -> gerar contrato, importar PDFs e backup dos gerados
     pendentes   -> contratos aguardando assinatura
     renovar     -> estender a vigência (6 meses / 1 ano) sem contrato novo
     novo-curso  -> contrato de um curso novo para aluno que já é daqui */
function contarContratosPendentes(){
  const c = state.contratosInst;
  if(!c.carregado || !state.instAlunos) return 0;
  const salvos = c.itens;
  let n = 0;
  state.instAlunos.forEach(a => {
    if(a.contratoStatus !== "pendente" && !salvos.some(m => m.alunoId === a.id && m.status === "pendente")) return;
    const pend = salvos.filter(m => m.alunoId === a.id && m.status === "pendente");
    n += pend.length || 1;
  });
  return n;
}

function contratosView(school){
  const tab = ["gerar", "pendentes", "renovar", "novo-curso"].includes(state.contratosTab) ? state.contratosTab : "gerar";
  const badges = { pendentes: contarContratosPendentes(), renovar: contarRenovacoesAtencao() };
  const aviso = state.instituicaoMensagem
    ? `<p class="teacher-success institution-success">${escapeHtml(state.instituicaoMensagem)}</p>` : "";

  let corpo = "";
  if(tab === "pendentes"){
    corpo = contratosPendentesCard()
      || `<div class="management-card management-card-wide" style="max-width:none;"><h3>Aguardando assinatura</h3><p class="contrato-vazio">Nenhum contrato aguardando assinatura. 🎉</p></div>`;
  } else if(tab === "renovar"){
    corpo = contratosRenovarView();
  } else if(tab === "novo-curso"){
    corpo = contratosNovoCursoView();
  } else {
    corpo = `
    <div class="management-grid">
      <div class="management-card">
        <h3>Contratos</h3>
        <p>Monte o contrato de prestação de serviços já preenchido, pronto para imprimir ou salvar em PDF e colher as assinaturas.</p>
        <button class="teacher-primary-btn" data-action="abrir-contrato-modal">${ICONS.fileText} Gerar contrato</button>
        <p class="section-eyebrow" style="margin-top:8px;">O modelo (Salto do Lontra ou Nova Prata do Iguaçu) é definido pelo CNPJ escolhido.</p>
      </div>
      <div class="management-card">
        <h3>Importar contratos</h3>
        <p>Envie os PDFs dos contratos e o sistema cadastra os alunos (e responsáveis) de uma vez, com uma prévia pra conferir antes de salvar. Pra cada contrato você diz se já foi assinado e em qual turma o aluno entra.</p>
        <button class="teacher-primary-btn" data-action="abrir-importar-contratos-modal">${ICONS.upload} Importar contratos</button>
        <p class="section-eyebrow" style="margin-top:8px;">Funciona melhor com os PDFs do próprio modelo da escola — outros formatos podem vir com campos em branco pra preencher na mão.</p>
      </div>
    </div>
    ${backupContratosCard()}
    ${pastaLocalCard()}`;
  }

  return `
    <div class="screen-layout screen-layout-contratos">
      <header class="screen-intro"><div><span class="screen-kicker">Matrículas e documentos</span><h2 class="section-title">Contratos</h2>
      <p class="section-eyebrow">Gere, importe, renove e acompanhe a assinatura dos contratos de ${escapeHtml(school.nome)}.</p></div></header>
      <div class="contratos-nav-wrap">${contratosSubnavHtml(tab, badges)}</div>
      <div class="contratos-corpo">${corpo}</div>
      ${aviso}
    </div>`;
}

/* ---------- Cancelamento / encerramento do cadastro ---------- */
/* Aluno saiu da escola: vira "cancelado", sai de TODAS as turmas (a chamada lê o NOME
   dentro de turmas/{id}.alunos, então tirar de lá é o que faz ele sumir da chamada) e
   sai do resumo da escola. O cadastro fica guardado como "cancelado" — é ele que
   alimenta as Estatísticas e o histórico (contratos, financeiro). Para apagar de vez,
   continua existindo "Excluir aluno". */
async function cancelarMatriculaDoAluno(aluno, { motivo = "", data = "" } = {}){
  const escolaId = state.escolaSelecionadaId;
  const resumoAntigo = { nome: aluno.nome, turma: aluno.turma };
  const dados = {
    situacao: "cancelado",
    situacaoEm: data || dataDeHojeISO(),
    motivoSaida: String(motivo || "").trim(),
  };
  await updateDoc(doc(db, "alunos", aluno.id), dados);
  Object.assign(aluno, dados);

  let turmasOk = true;
  let vipDesativadas = 0;
  try {
    const alvoNome = normalizarNome(aluno.nome);
    // homônimo ainda ativo na unidade: não mexe nas turmas, pra não tirar o aluno errado
    const homonimo = (state.instAlunos || []).some(a => a.id !== aluno.id && a.situacao !== "cancelado" && normalizarNome(a.nome) === alvoNome);
    if(!homonimo){
      const turmasSnap = await getDocs(query(collection(db, "turmas"), where("escolaId", "==", escolaId)));
      await Promise.all(turmasSnap.docs.map(async d => {
        const todos = d.data().alunos || [];
        const gravados = todos.filter(n => normalizarNome(n) === alvoNome);
        if(!gravados.length) return;
        const local = (state.instTurmas || []).find(t => t.id === d.id);
        if(todos.length === 1){
          // Turma VIP (só esse aluno): não apaga nem esvazia. Fica DESATIVADA — some da tela do
          // professor (ver carregamento do perfil), mas continua na secretaria pra gerenciar.
          const marca = { ativa: false, desativada: true, desativadaEm: dados.situacaoEm, desativadaMotivo: "Aluno VIP cancelado" };
          await updateDoc(d.ref, marca);
          if(local) Object.assign(local, marca);
          vipDesativadas++;
          return;
        }
        // Turma com vários alunos: o aluno só sai da turma.
        await updateDoc(d.ref, { alunos: arrayRemove(...gravados) });
        if(local) local.alunos = (local.alunos || []).filter(n => normalizarNome(n) !== alvoNome);
      }));
    } else {
      turmasOk = false;
    }
  } catch(e){
    turmasOk = false;
    console.warn("Não consegui tirar o aluno cancelado das turmas:", e?.code || e);
  }
  try {
    await updateDoc(doc(db, "escolas", escolaId), { alunos: arrayRemove(resumoAntigo) });
  } catch(_e){ /* resumo da escola: não bloqueia o cancelamento */ }
  return { turmasOk, vipDesativadas };
}

/* Aluno VIP voltou a ficar ativo: reativa a turma dele (só 1 aluno) que foi desativada no cancelamento. */
async function reativarTurmasVipDoAluno(aluno){
  const alvoNome = normalizarNome(aluno.nome);
  const turmas = (state.instTurmas || []).filter(t => t.desativada && (t.alunos || []).length === 1 && normalizarNome(t.alunos[0]) === alvoNome);
  await Promise.all(turmas.map(async t => {
    await updateDoc(doc(db, "turmas", t.id), { ativa: true, desativada: false, desativadaEm: "", desativadaMotivo: "" });
    t.ativa = true; t.desativada = false; t.desativadaEm = ""; t.desativadaMotivo = "";
  }));
  return turmas.length;
}

function mensagemDeCancelamento(aluno, r){
  return `Matrícula de ${aluno.nome} cancelada.` + (r.turmasOk
    ? (r.vipDesativadas
        ? " A turma VIP foi desativada: saiu da agenda do professor e liberou o horário na agenda da secretaria. O histórico continua salvo e a turma pode ser reativada pela secretaria."
        : " Ele saiu das turmas e deixou de entrar na chamada.")
    : " Atenção: não consegui tirar o nome das turmas (ou há outro aluno ativo com o mesmo nome). Confira na ficha, em “Turmas”.");
}

/* ---------- Término do contrato (obrigatório) ---------- */
function isoMaisDias(n){
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/* Alunos ativos sem data de término do contrato: nenhuma matrícula registrada, ou
   matrícula sem término. Essas pessoas precisam ter a data informada. */
function pendenciasDeTermino(){
  const out = [];
  (state.instAlunos || []).filter(a => a.situacao === "ativo").forEach(a => {
    const ms = a.matriculas || [];
    if(!ms.length) out.push({ aluno: a, mat: null });
    else ms.filter(m => !m.termino).forEach(m => out.push({ aluno: a, mat: m }));
  });
  return out.sort((x, y) => x.aluno.nome.localeCompare(y.aluno.nome));
}

/* Contratos vencidos ou que vencem nos próximos 7 dias (alunos ativos). */
function vencimentosParaAviso(){
  const hoje = dataDeHojeISO();
  const limite = isoMaisDias(7);
  return matriculasDaUnidade()
    .filter(l => l.mat.termino && l.mat.termino <= limite)
    .map(l => ({ ...l, vencido: l.mat.termino < hoje }));
}

async function definirTerminoDaMatricula(alunoId, matId, curso, termino){
  if(!matId) return registrarMatricula(alunoId, { curso, inicio: "", termino, meses: 0 });
  const ref = doc(db, "alunos", alunoId);
  const snap = await getDoc(ref);
  const atuais = normalizarMatriculas(snap.data()?.matriculas);
  const lista = atuais.map(m => m.id === matId ? { ...m, termino, curso: m.curso || curso } : m);
  await updateDoc(ref, { matriculas: lista });
  const local = (state.instAlunos || []).find(a => a.id === alunoId);
  if(local) local.matriculas = lista;
}

function abrirTerminoModal(alunoId, matId){
  const aluno = (state.instAlunos || []).find(a => a.id === alunoId);
  if(!aluno) return;
  const mat = (aluno.matriculas || []).find(m => m.id === matId) || null;
  state.terminoModal = {
    aberto: true, alunoId: aluno.id, alunoNome: aluno.nome, matId: mat?.id || "",
    curso: mat?.curso || aluno.turma || "", termino: mat?.termino || "", salvando: false, erro: "",
  };
  render();
}

function terminoModalHtml(){
  const m = state.terminoModal;
  if(!m || !m.aberto) return "";
  return `
  <div class="aluno-modal-backdrop" data-action="termino-fechar">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Informar término do contrato" data-action="noop" style="max-width:460px;">
      <div class="aluno-modal-head">
        <div><h2>Término do contrato</h2><p class="section-eyebrow" style="margin:2px 0 0;">${escapeHtml(m.alunoNome)}</p></div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="termino-fechar" aria-label="Fechar">${ICONS.close}</button>
      </div>
      <div class="aluno-modal-section">
        <label class="teacher-label" for="termino-curso" style="display:block;">Curso do contrato</label>
        <input id="termino-curso" class="teacher-text-input" placeholder="Ex.: Inglês, Reforço…" value="${escapeHtml(m.curso)}" />
        <label class="teacher-label" for="termino-data" style="display:block;margin-top:10px;">Data de término do contrato</label>
        <input id="termino-data" type="date" class="teacher-text-input" value="${escapeHtml(m.termino)}" />
        <p class="section-eyebrow" style="margin:6px 0 0;">Com a data registrada, o aluno entra no controle de vencimento e na aba Renovações.</p>
        ${m.erro ? `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin-top:8px;">${escapeHtml(m.erro)}</p>` : ""}
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;">
          <button type="button" class="teacher-primary-btn" style="margin-top:0;" data-action="termino-salvar" ${m.salvando ? "disabled" : ""}>${m.salvando ? "Salvando…" : "Salvar término"}</button>
          <button type="button" class="btn-secondary" data-action="termino-fechar" ${m.salvando ? "disabled" : ""}>Cancelar</button>
        </div>
      </div>
    </div>
  </div>`;
}

/* ---------- Aviso de contratos vencendo / sem término ---------- */
/* Abre sozinho (uma vez por sessão) quando há contrato vencido, vencendo em até 7 dias
   ou aluno sem data de término. Leva para a tela de renovação; quem não renovar pode
   ser cancelado ali mesmo (sai da turma e da chamada). */
function avisoVencimentosModal(){
  const escolaId = state.escolaSelecionadaId;
  if(!escolaId || state.avisoVencDispensado) return "";
  if(state.instAlunos === null || state.instAlunosEscolaId !== escolaId){
    if(!state.instAlunosCarregando) setTimeout(() => {
      if(state.instAlunos === null && !state.instAlunosCarregando) carregarAlunosDaInstituicao(escolaId);
    }, 0);
    return "";
  }
  if(state.renovacao?.aberto || state.terminoModal?.aberto) return "";
  const venc = vencimentosParaAviso();
  const semTermino = pendenciasDeTermino();
  if(!venc.length && !semTermino.length) return "";

  const linha = ({ aluno, mat, vencido }) => `
    <div class="pendente-contrato-item">
      <div class="pendente-contrato-info">
        <strong>${escapeHtml(aluno.nome)}</strong>
        <span>${escapeHtml(mat.curso || "Curso não informado")} · ${vencido ? `<span class="renov-pill is-vencido">Venceu em ${escapeHtml(formatarDataBr(mat.termino))}</span>` : `<span class="renov-pill is-vencendo">Vence em ${escapeHtml(formatarDataBr(mat.termino))}</span>`}</span>
      </div>
      <div class="pendente-contrato-acoes">
        <button type="button" class="aniversario-btn" data-action="renovar-abrir" data-aluno="${escapeHtml(aluno.id)}" data-mat="${escapeHtml(mat.id)}" data-meses="6">Renovar</button>
        ${vencido ? `<button type="button" class="btn-danger" style="padding:6px 10px;font-size:12.5px;" data-action="renov-cancelar-aluno" data-aluno="${escapeHtml(aluno.id)}" ${state.renovCancelandoId ? "disabled" : ""}>${state.renovCancelandoId === aluno.id ? "Cancelando…" : "Não renovou — cancelar"}</button>` : ""}
      </div>
    </div>`;

  const vencHtml = venc.length ? `
    <h3 class="teacher-label" style="margin-top:4px;">Contratos vencidos ou vencendo (${venc.length})</h3>
    <div class="pendente-contrato-lista">${venc.slice(0, 15).map(linha).join("")}</div>
    ${venc.length > 15 ? `<p class="section-eyebrow" style="margin:6px 0 0;">E mais ${venc.length - 15}. Veja todos na aba Contratos › Renovar.</p>` : ""}` : "";
  const semHtml = semTermino.length ? `
    <h3 class="teacher-label" style="margin-top:14px;">Sem data de término do contrato (${semTermino.length})</h3>
    <p class="section-eyebrow" style="margin:0;">Esses alunos precisam ter a data de término informada. Faça isso em Contratos › Renovar.</p>` : "";

  return `
  <div class="aluno-modal-backdrop" data-action="aviso-venc-fechar">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Contratos para renovar" data-action="noop" style="max-width:640px;">
      <div class="aluno-modal-head">
        <div><h2>Contratos para renovar</h2><p class="section-eyebrow" style="margin:2px 0 0;">Quem não renovar tem o cadastro cancelado e sai das turmas e da chamada.</p></div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="aviso-venc-fechar" aria-label="Fechar">${ICONS.close}</button>
      </div>
      <div class="aluno-modal-section">
        ${vencHtml}${semHtml}
        ${state.instituicaoMensagem ? `<p class="teacher-success" style="margin-top:10px;">${escapeHtml(state.instituicaoMensagem)}</p>` : ""}
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px;">
          <button type="button" class="teacher-primary-btn" style="margin-top:0;" data-action="aviso-venc-ir">Ir para a tela de renovação</button>
          <button type="button" class="btn-secondary" data-action="aviso-venc-fechar">Lembrar depois</button>
        </div>
      </div>
    </div>
  </div>`;
}

/* ---------- Renovações ---------- */
function matriculasDaUnidade(){
  const hoje = dataDeHojeISO();
  const linhas = [];
  (state.instAlunos || []).filter(a => a.situacao === "ativo").forEach(a => {
    (a.matriculas || []).forEach(m => linhas.push({ aluno: a, mat: m, sit: matriculaSituacao(m.termino, hoje) }));
  });
  return linhas.sort((x, y) =>
    String(x.mat.termino || "9999-99-99").localeCompare(String(y.mat.termino || "9999-99-99"))
    || x.aluno.nome.localeCompare(y.aluno.nome));
}

function contarRenovacoesAtencao(){
  return matriculasDaUnidade().filter(l => l.sit.tipo === "vencido" || l.sit.tipo === "vencendo").length
    + pendenciasDeTermino().length;
}

function linhaRenovacaoHtml({ aluno, mat, sit }){
  const ult = mat.renovacoes[mat.renovacoes.length - 1];
  const vigencia = mat.inicio && mat.termino
    ? `${formatarDataBr(mat.inicio)} a ${formatarDataBr(mat.termino)}`
    : mat.termino ? `até ${formatarDataBr(mat.termino)}` : "sem término registrado";
  return `
    <div class="pendente-contrato-item">
      <div class="pendente-contrato-info">
        <strong>${escapeHtml(aluno.nome)}</strong>
        <span>${escapeHtml(mat.curso || "Curso não informado")} · Vigência ${escapeHtml(vigencia)}</span>
        <span><span class="renov-pill is-${sit.tipo}">${escapeHtml(sit.rotulo)}</span>${ult ? ` <span class="renov-historico">· última renovação em ${escapeHtml(formatarDataBr(ult.em))} (+${ult.meses} ${ult.meses === 1 ? "mês" : "meses"})${mat.renovacoes.length > 1 ? ` · ${mat.renovacoes.length} renovações` : ""}</span>` : ""}</span>
      </div>
      <div class="pendente-contrato-acoes">
        <button type="button" class="aniversario-btn" data-action="renovar-abrir" data-aluno="${escapeHtml(aluno.id)}" data-mat="${escapeHtml(mat.id)}" data-meses="6">Renovar 6 meses</button>
        <button type="button" class="aniversario-btn" data-action="renovar-abrir" data-aluno="${escapeHtml(aluno.id)}" data-mat="${escapeHtml(mat.id)}" data-meses="12">Renovar 1 ano</button>
        ${ult ? `<button type="button" class="attendance-btn" title="Apaga o contrato renovado e volta a vigência anterior" data-action="renov-desfazer" data-aluno="${escapeHtml(aluno.id)}" data-mat="${escapeHtml(mat.id)}" ${state.renovDesfazendo ? "disabled" : ""}>${ICONS.trash} ${state.renovDesfazendo === mat.id ? "Excluindo…" : "Excluir última renovação"}</button>` : ""}
        ${sit.tipo === "vencido" ? `<button type="button" class="btn-danger" style="padding:6px 10px;font-size:12.5px;" data-action="renov-cancelar-aluno" data-aluno="${escapeHtml(aluno.id)}" ${state.renovCancelandoId ? "disabled" : ""}>${state.renovCancelandoId === aluno.id ? "Cancelando…" : "Não renovou — cancelar"}</button>` : ""}
      </div>
    </div>`;
}

function semTerminoHtml(){
  const lista = pendenciasDeTermino();
  if(!lista.length) return "";
  return `
      <div class="renov-escolher" style="border-color:var(--gold, #b8893b);">
        <h4 class="teacher-label" style="margin:0 0 4px;">Sem data de término do contrato (${lista.length})</h4>
        <p class="section-eyebrow" style="margin:0 0 8px;">Informe a data de término de cada aluno abaixo. Sem ela o sistema não consegue avisar quando o contrato vencer.</p>
        <div class="pendente-contrato-lista">${lista.slice(0, 40).map(({ aluno, mat }) => `
          <div class="pendente-contrato-item">
            <div class="pendente-contrato-info">
              <strong>${escapeHtml(aluno.nome)}</strong>
              <span>${escapeHtml((mat && mat.curso) || aluno.turma || "Sem curso")} · <span class="renov-pill">Sem término registrado</span></span>
            </div>
            <div class="pendente-contrato-acoes">
              <button type="button" class="aniversario-btn" data-action="termino-abrir" data-aluno="${escapeHtml(aluno.id)}" data-mat="${escapeHtml(mat ? mat.id : "")}">Informar término</button>
            </div>
          </div>`).join("")}</div>
        ${lista.length > 40 ? `<p class="section-eyebrow" style="margin:6px 0 0;">Mostrando 40 de ${lista.length}; ao salvar, a lista avança.</p>` : ""}
      </div>`;
}

function contratosRenovarView(){
  if(state.instAlunosCarregando || state.instAlunos === null){
    return `<div class="management-card management-card-wide" style="max-width:none;"><h3>Renovações</h3><p>Carregando…</p></div>`;
  }
  const busca = normalizarNome(state.renovBusca || "");
  const todas = matriculasDaUnidade();
  const atencao = todas.filter(l => l.sit.tipo === "vencido" || l.sit.tipo === "vencendo" || l.sit.tipo === "sem");
  let linhas = (state.renovFiltro === "todos" || busca) ? todas : atencao;
  if(busca) linhas = linhas.filter(l => normalizarNome(l.aluno.nome).includes(busca));

  // quem ainda não tem vigência registrada só aparece na busca
  const semVigencia = busca
    ? (state.instAlunos || []).filter(a => a.situacao === "ativo" && !(a.matriculas || []).length && normalizarNome(a.nome).includes(busca)).slice(0, 15)
    : [];

  const corpoLinhas = linhas.map(linhaRenovacaoHtml).join("")
    + semVigencia.map(a => `
    <div class="pendente-contrato-item">
      <div class="pendente-contrato-info">
        <strong>${escapeHtml(a.nome)}</strong>
        <span>${escapeHtml(a.turma || "Sem turma")} · <span class="renov-pill">Sem vigência registrada</span></span>
      </div>
      <div class="pendente-contrato-acoes">
        <button type="button" class="aniversario-btn" data-action="renovar-abrir" data-aluno="${escapeHtml(a.id)}" data-mat="" data-meses="6">Registrar e renovar 6 meses</button>
        <button type="button" class="aniversario-btn" data-action="renovar-abrir" data-aluno="${escapeHtml(a.id)}" data-mat="" data-meses="12">Registrar e renovar 1 ano</button>
      </div>
    </div>`).join("");

  const vazio = busca ? "Nenhum aluno encontrado com esse nome."
    : state.renovFiltro === "todos" ? "Nenhuma vigência registrada ainda. Ela passa a ser guardada a cada contrato gerado ou importado; para os alunos antigos, busque o nome e use “Registrar e renovar”."
    : "Ninguém para renovar nos próximos 60 dias. 🎉 Para ver todas as vigências, use “Todas”. Alunos antigos sem vigência registrada aparecem quando você busca pelo nome.";

  return `
    <div class="management-card management-card-wide" style="max-width:none;">
      <h3>Renovar contratos${state.renovFiltro === "todos" || busca ? "" : ` (${atencao.length})`}</h3>
      <p>Renove por 6 meses ou 1 ano sem gerar contrato novo: o aluno mantém o contrato, o cadastro e os logins. O novo término conta a partir do dia seguinte ao término atual.</p>
      ${semTerminoHtml()}
      <div class="renov-escolher">
        <label class="contrato-campo" style="max-width:460px;">
          <span>Renovar um aluno específico</span>
          <select class="teacher-text-input" data-renov-pick="1">
            <option value="">— escolha o aluno —</option>
            ${(state.instAlunos || []).filter(a => a.situacao === "ativo").sort((a, b) => a.nome.localeCompare(b.nome))
              .map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.nome)}${a.turma ? ` · ${escapeHtml(a.turma)}` : ""}</option>`).join("")}
          </select>
        </label>
        <p class="section-eyebrow" style="margin:6px 0 0;">Serve para qualquer aluno ativo, esteja ou não na lista abaixo. Se ele tiver mais de um curso, você escolhe qual contrato renovar.</p>
      </div>
      <div class="renov-toolbar">
        <div class="search-wrap">
          ${ICONS.search}
          <input class="search-input" id="renovar-busca" placeholder="Filtrar a lista pelo nome" value="${escapeHtml(state.renovBusca || "")}" />
        </div>
        <div class="renov-filtros">
          <button type="button" class="renov-filtro ${state.renovFiltro !== "todos" ? "active" : ""}" data-action="renov-filtro" data-key="atencao">Vencidos e a vencer</button>
          <button type="button" class="renov-filtro ${state.renovFiltro === "todos" ? "active" : ""}" data-action="renov-filtro" data-key="todos">Todas (${todas.length})</button>
        </div>
      </div>
      ${state.renovDesfazErro ? `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin:0 0 8px;">${escapeHtml(state.renovDesfazErro)}</p>` : ""}
      ${state.renovDesfazMsg ? `<p class="teacher-success" style="margin:0 0 8px;">${escapeHtml(state.renovDesfazMsg)}</p>` : ""}
      ${corpoLinhas ? `<div class="pendente-contrato-lista">${corpoLinhas}</div>` : `<p class="contrato-vazio">${vazio}</p>`}
    </div>`;
}

/* ---------- Novo curso para aluno existente ---------- */
function contratosNovoCursoView(){
  if(state.instAlunosCarregando || state.instAlunos === null){
    return `<div class="management-card management-card-wide" style="max-width:none;"><h3>Novo curso</h3><p>Carregando…</p></div>`;
  }
  const busca = normalizarNome(state.novoCursoBusca || "");
  const ativos = (state.instAlunos || []).filter(a => a.situacao === "ativo").sort((a, b) => a.nome.localeCompare(b.nome));
  const filtrados = busca ? ativos.filter(a => normalizarNome(a.nome).includes(busca)) : ativos;
  const mostrar = filtrados.slice(0, 30);
  const linhas = mostrar.map(a => {
    const cursos = [...new Set((a.matriculas || []).map(m => m.curso).filter(Boolean))];
    return `
    <div class="pendente-contrato-item">
      <div class="pendente-contrato-info">
        <strong>${escapeHtml(a.nome)}</strong>
        <span class="novo-curso-cursos">${escapeHtml(a.turma || "Sem turma")}${cursos.length ? ` · Cursos com contrato: ${escapeHtml(cursos.join(", "))}` : ""}</span>
      </div>
      <div class="pendente-contrato-acoes">
        <button type="button" class="aniversario-btn" data-action="novo-curso-abrir" data-id="${escapeHtml(a.id)}">${ICONS.fileText} Novo curso</button>
      </div>
    </div>`;
  }).join("");
  return `
    <div class="management-card management-card-wide" style="max-width:none;">
      <h3>Novo curso para aluno que já estuda aqui</h3>
      <p>Por exemplo: quem faz Inglês e vai começar Informática. O formulário já vem com os dados do aluno e do responsável; você só escolhe o curso, o horário e os valores. <b>Nenhum login novo é criado</b> — o contrato novo usa o cadastro e os acessos que já existem.</p>
      <div class="renov-toolbar">
        <div class="search-wrap">
          ${ICONS.search}
          <input class="search-input" id="novocurso-busca" placeholder="Buscar aluno pelo nome" value="${escapeHtml(state.novoCursoBusca || "")}" />
        </div>
        <span class="lista-contador"><strong>${filtrados.length}</strong> ${filtrados.length === 1 ? "aluno" : "alunos"}</span>
      </div>
      ${linhas ? `<div class="pendente-contrato-lista">${linhas}</div>` : `<p class="contrato-vazio">Nenhum aluno encontrado.</p>`}
      ${filtrados.length > mostrar.length ? `<p class="section-eyebrow" style="margin-top:10px;">Mostrando ${mostrar.length} de ${filtrados.length}. Digite o nome para filtrar.</p>` : ""}
    </div>`;
}

/* Seção "Professores": lista quem já está cadastrado na unidade e permite
   abrir um modal por pessoa com as turmas dele. */
function professoresSection(){
  if(state.gestaoEquipeCarregando){
    return `<div style="padding:20px;font-size:14px;color:var(--slate);">Carregando professores…</div>`;
  }
  if(state.gestaoEquipeErro){
    return `<div style="padding:20px;font-size:14px;color:var(--red,#C4544A);">${escapeHtml(state.gestaoEquipeErro)}</div>`;
  }
  const todos = state.gestaoProfessores || [];
  const busca = (state.profBusca || "").trim().toLowerCase();
  const professores = busca ? todos.filter(p => (p.nome || "").toLowerCase().includes(busca)) : todos;
  const linhasProfessores = professores.map(p => `
    <div class="row aluno-row pessoa-row pessoa-row-quebra" style="cursor:default;">
      <button type="button" class="pessoa-principal" data-action="abrir-professor-turmas" data-id="${escapeHtml(p.id)}" data-nome="${escapeHtml(p.nome)}">
        ${avatarHtml(fotoDoProfessor(p), iniciaisDoNome(p.nome))}
        <span class="pessoa-info">
          <span class="pessoa-nome">${escapeHtml(p.nome)}</span>
          <span class="pessoa-sub">${escapeHtml(p.disciplinas.join(", ") || "Sem disciplina definida")}</span>
        </span>
      </button>
      <span class="pessoa-meta">
        <button type="button" class="icon-acao" data-action="abrir-ficha-usuario" data-id="${escapeHtml(p.id)}" data-nome="${escapeHtml(p.nome)}" aria-label="Ver ficha (contato de emergência, alergias…)" title="Ver ficha">${ICONS.shield}</button>
        <button type="button" class="icon-acao" data-action="abrir-acesso-usuario" data-tipo="professor" data-id="${escapeHtml(p.id)}" data-uid="${escapeHtml(p.id)}" data-nome="${escapeHtml(p.nome)}" data-email="${escapeHtml(p.email || "")}" aria-label="Senha e acesso" title="Senha e acesso">${ICONS.key}</button>
        <button type="button" class="icon-acao" data-action="abrir-editar-professor" data-id="${escapeHtml(p.id)}" data-nome="${escapeHtml(p.nome)}" aria-label="Editar professor" title="Editar">${ICONS.pencil}</button>
        <button type="button" class="icon-acao icon-acao-perigo" data-action="confirmar-excluir-professor" data-id="${escapeHtml(p.id)}" data-nome="${escapeHtml(p.nome)}" aria-label="Excluir professor" title="Excluir" ${state.editProfessorExcluindoId === p.id ? "disabled" : ""}>${state.editProfessorExcluindoId === p.id ? "…" : ICONS.trash}</button>
      </span>
    </div>`).join("") || `<div class="lista-vazia">${busca ? "Nenhum professor encontrado." : "Nenhum professor cadastrado nesta unidade ainda."}</div>`;

  return `
    <div class="lista-toolbar">
      <div class="search-wrap">
        ${ICONS.search}
        <input class="search-input" id="prof-busca" placeholder="Buscar professor pelo nome" value="${escapeHtml(state.profBusca || "")}" />
      </div>
      <span class="lista-contador"><strong>${todos.length}</strong> ${todos.length === 1 ? "professor" : "professores"}</span>
    </div>
    <div class="card flush lista-pessoas">${linhasProfessores}</div>`;
}

/* Seção "Responsáveis": lista quem já está cadastrado na unidade e permite
   abrir um modal por pessoa com os alunos vinculados. */
function responsaveisSection(){
  if(state.gestaoEquipeCarregando){
    return `<div style="padding:20px;font-size:14px;color:var(--slate);">Carregando responsáveis…</div>`;
  }
  if(state.gestaoEquipeErro){
    return `<div style="padding:20px;font-size:14px;color:var(--red,#C4544A);">${escapeHtml(state.gestaoEquipeErro)}</div>`;
  }
  const todos = state.gestaoResponsaveis || [];
  const busca = (state.respBusca || "").trim().toLowerCase();
  const responsaveis = busca ? todos.filter(r => (r.nome || "").toLowerCase().includes(busca)) : todos;
  const linhasResponsaveis = responsaveis.map(r => {
    const qtd = r.alunosIds.length;
    return `
    <div class="row aluno-row pessoa-row" style="cursor:default;">
      <button type="button" class="pessoa-principal" data-action="abrir-responsavel-vinculos" data-id="${escapeHtml(r.id)}" data-nome="${escapeHtml(r.nome)}">
        ${avatarHtml(FOTO_PADRAO.responsavel, iniciaisDoNome(r.nome))}
        <span class="pessoa-info">
          <span class="pessoa-nome">${escapeHtml(r.nome)}</span>
          <span class="pessoa-sub">${r.parentesco ? `${escapeHtml(parentescoLabel(r.parentesco))} · ` : ""}${qtd} ${qtd === 1 ? "aluno vinculado" : "alunos vinculados"}</span>
        </span>
      </button>
      <span class="pessoa-meta">
        ${r.uid ? "" : `<span class="status-pill status-pill-aviso">Sem login</span>`}
        <button type="button" class="icon-acao" title="Senha e acesso" data-action="abrir-acesso-usuario" data-tipo="responsavel" data-id="${escapeHtml(r.id)}" data-uid="${escapeHtml(r.uid || "")}" data-nome="${escapeHtml(r.nome)}" data-email="${escapeHtml(r.email || "")}" aria-label="Senha e acesso">${ICONS.key}</button>
        <button type="button" class="icon-acao icon-acao-perigo" title="Excluir responsável" data-action="abrir-acesso-usuario" data-tipo="responsavel" data-id="${escapeHtml(r.id)}" data-uid="${escapeHtml(r.uid || "")}" data-nome="${escapeHtml(r.nome)}" data-email="${escapeHtml(r.email || "")}" data-excluir="1" aria-label="Excluir responsável">${ICONS.trash}</button>
      </span>
    </div>`;
  }).join("") || `<div class="lista-vazia">${busca ? "Nenhum responsável encontrado." : "Nenhum responsável cadastrado nesta unidade ainda."}</div>`;

  return `
    <div class="lista-toolbar">
      <div class="search-wrap">
        ${ICONS.search}
        <input class="search-input" id="resp-busca" placeholder="Buscar responsável pelo nome" value="${escapeHtml(state.respBusca || "")}" />
      </div>
      <span class="lista-contador"><strong>${todos.length}</strong> ${todos.length === 1 ? "responsável" : "responsáveis"}</span>
    </div>
    <div class="card flush lista-pessoas">${linhasResponsaveis}</div>`;
}

/* Modal "Turmas de {professor}" — lista as turmas já criadas para o
   professor (coleção "turmas") e um formulário pra criar uma nova,
   escolhendo disciplina (dentre as do próprio professor) e os alunos
   da unidade que vão fazer parte dela. */
function professorTurmasModal(){
  if(!state.profTurmasModalAberto) return "";
  const professor = (state.gestaoProfessores || []).find(p => p.id === state.profTurmasModalId);
  const disciplinasProfessor = professor ? professor.disciplinas : [];

  // Seletor de professor: aparece sempre, pra dar pra criar/ver turmas de
  // qualquer professor a partir daqui (não só clicando num professor
  // específico na lista da aba "Professores").
  const professoresDisponiveis = state.gestaoProfessores || [];
  const seletorProfessorHtml = `
    <div class="aluno-modal-section">
      <h3 class="teacher-label">Professor</h3>
      ${state.gestaoEquipeCarregando
        ? `<p class="section-eyebrow" style="margin:6px 0;">Carregando professores…</p>`
        : professoresDisponiveis.length === 0
          ? `<p class="section-eyebrow" style="margin:6px 0;">Nenhum professor cadastrado nesta unidade ainda.</p>`
          : `<select id="turma-modal-professor" class="teacher-text-input">
              <option value="" ${!state.profTurmasModalId ? "selected" : ""} disabled>Selecione o professor</option>
              ${professoresDisponiveis.map(p => `<option value="${escapeHtml(p.id)}" ${state.profTurmasModalId === p.id ? "selected" : ""}>${escapeHtml(p.nome)}</option>`).join("")}
            </select>`}
    </div>`;

  if(!professor){
    return `
    <div class="aluno-modal-backdrop" data-action="fechar-professor-turmas-modal">
      <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Nova turma" data-action="noop">
        <div class="aluno-modal-head">
          <div><h2>Nova turma</h2><p class="section-eyebrow" style="margin:2px 0 0;">Escolha o professor pra ver as turmas dele ou criar uma nova.</p></div>
          <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="fechar-professor-turmas-modal" aria-label="Fechar">${ICONS.close}</button>
        </div>
        ${seletorProfessorHtml}
      </div>
    </div>`;
  }

  let listaTurmasHtml;
  if(state.profTurmasModalCarregando){
    listaTurmasHtml = `<p class="section-eyebrow" style="margin:6px 0;">Carregando turmas…</p>`;
  } else if(!state.profTurmasModalTurmas || state.profTurmasModalTurmas.length === 0){
    listaTurmasHtml = `<p class="section-eyebrow" style="margin:6px 0;">Nenhuma turma vinculada a este professor ainda.</p>`;
  } else {
    listaTurmasHtml = `<div class="aluno-modal-resp-list">${state.profTurmasModalTurmas.map(t => `
      <div class="aluno-modal-resp-item" style="align-items:flex-start;">
        <span>
          <span style="font-weight:600;color:var(--ink);font-size:13.5px;display:block;">${escapeHtml(t.nome)}</span>
          <span style="color:var(--slate);font-size:12px;">${escapeHtml(t.disciplina || "")}${t.horario ? ` · ${escapeHtml(t.horario)}` : ""}${t.sala ? ` · ${escapeHtml(t.sala)}` : ""} · ${(t.alunos || []).length} aluno(s)</span>
        </span>
        <span style="display:flex;gap:6px;flex-shrink:0;">
        <button type="button" class="attendance-btn" data-action="transf-abrir" data-id="${escapeHtml(t.id)}" data-origem="${escapeHtml(state.profTurmasModalId || "")}" title="Passar esta turma (e as chamadas) para outro professor">Transferir</button>
        <button type="button" class="attendance-btn" data-action="excluir-turma-professor" data-id="${escapeHtml(t.id)}" aria-label="Excluir turma" ${state.profTurmaExcluindoId === t.id ? "disabled" : ""}>${state.profTurmaExcluindoId === t.id ? "…" : state.profTurmaExcluirConfirmId === t.id ? "Confirmar" : ICONS.trash}</button>
        </span>
      </div>`).join("")}</div>${state.profTurmasModalTurmas.length > 1 ? `
      <button type="button" class="attendance-btn" style="margin-top:8px;" data-action="transf-abrir" data-ids="${escapeHtml(state.profTurmasModalTurmas.map(t => t.id).join(","))}" data-origem="${escapeHtml(state.profTurmasModalId || "")}">Transferir todas as turmas para outro professor</button>` : ""}`;
  }

  const alunosEscola = state.gestaoAlunosEscola || [];
  const checklistAlunosHtml = state.gestaoAlunosCarregando
    ? `<p class="section-eyebrow" style="margin:6px 0;">Carregando lista de alunos…</p>`
    : alunosEscola.length === 0
      ? `<p class="section-eyebrow" style="margin:6px 0;">Nenhum aluno cadastrado nesta unidade ainda.</p>`
      : `<div class="responsavel-vinculo-list">${alunosEscola.map(a => `
          <label class="responsavel-vinculo-item">
            <input type="checkbox" data-action="toggle-turma-aluno" data-nome="${escapeHtml(a.nome)}" ${state.novaTurmaAlunos.includes(a.nome) ? "checked" : ""} />
            <span>${escapeHtml(a.nome)}${a.turma ? ` · ${escapeHtml(a.turma)}` : ""}</span>
          </label>`).join("")}</div>`;

  const opcoesDisciplina = disciplinasProfessor.length
    ? disciplinasProfessor.map(d => `<option value="${escapeHtml(d)}" ${state.novaTurmaDisciplina === d ? "selected" : ""}>${escapeHtml(d)}</option>`).join("")
    : `<option value="" disabled selected>Este professor não tem disciplinas cadastradas</option>`;

  return `
  <div class="aluno-modal-backdrop" data-action="fechar-professor-turmas-modal">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Turmas do professor" data-action="noop">
      <div class="aluno-modal-head">
        <div>
          <h2>${escapeHtml(state.profTurmasModalNome)}</h2>
          <p class="section-eyebrow" style="margin:2px 0 0;">${escapeHtml(disciplinasProfessor.join(", ") || "Sem disciplina definida")}</p>
        </div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="fechar-professor-turmas-modal" aria-label="Fechar">${ICONS.close}</button>
      </div>

      ${seletorProfessorHtml}

      <div class="aluno-modal-section">
        <h3 class="teacher-label">Turmas já criadas</h3>
        ${listaTurmasHtml}
      </div>

      <div class="aluno-modal-section">
        <h3 class="teacher-label">Nova turma</h3>
        <input id="nova-turma-nome" class="teacher-text-input" placeholder="Nome da turma (ex.: Inglês — Turma A)" value="${escapeHtml(state.novaTurmaNome)}" />
        <select id="nova-turma-disciplina" class="teacher-text-input" style="margin-top:8px;" ${disciplinasProfessor.length === 0 ? "disabled" : ""}>
          <option value="" ${!state.novaTurmaDisciplina ? "selected" : ""} disabled>Selecione a disciplina</option>
          ${opcoesDisciplina}
        </select>
        <input id="nova-turma-horario" class="teacher-text-input" style="margin-top:8px;" placeholder="Horário (ex.: Seg e Qua, 14h)" value="${escapeHtml(state.novaTurmaHorario)}" />
        <input id="nova-turma-sala" class="teacher-text-input" style="margin-top:8px;" placeholder="Sala (opcional)" value="${escapeHtml(state.novaTurmaSala)}" />
        <div style="margin-top:8px;">
          <p class="section-eyebrow" style="margin:6px 0 4px;">Alunos desta turma</p>
          ${checklistAlunosHtml}
        </div>
        <button type="button" class="teacher-primary-btn" style="margin-top:10px;" data-action="criar-turma-professor" ${state.novaTurmaSalvando ? "disabled" : ""}>${state.novaTurmaSalvando ? "Salvando…" : "Criar turma"}</button>
        ${state.profTurmasModalErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(state.profTurmasModalErro)}</p>` : ""}
        ${state.profTurmasModalMensagem ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(state.profTurmasModalMensagem)}</p>` : ""}
      </div>
    </div>
  </div>`;
}

/* Modal "Editar professor" — troca o nome e as disciplinas do professor.
   Atualiza tanto o cadastro em "usuarios/{uid}" quanto todos os vínculos
   dele em "escolaProfessores" (um por unidade em que dá aula), pra manter
   os dois em sincronia — ver salvarEdicaoProfessor(). */
function editarProfessorModal(){
  if(!state.editProfessorModalAberto) return "";
  const disciplinasDisponiveis = cursosEModalidadesDaEscola(state.data.escolas?.[state.escolaSelecionadaId]?.nome || "");
  const opcoesDisciplinas = disciplinasDisponiveis.map(curso => `
    <label class="responsavel-vinculo-item">
      <input type="checkbox" data-action="toggle-disciplina-editar-professor" data-curso="${escapeHtml(curso)}" ${state.editProfessorDisciplinas.includes(curso) ? "checked" : ""} />
      <span>${escapeHtml(curso)}</span>
    </label>`).join("");

  return `
  <div class="aluno-modal-backdrop" data-action="fechar-editar-professor-modal">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Editar professor" data-action="noop">
      <div class="aluno-modal-head">
        <div><h2>Editar professor</h2></div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="fechar-editar-professor-modal" aria-label="Fechar">${ICONS.close}</button>
      </div>

      <div class="aluno-modal-section">
        <h3 class="teacher-label">Nome</h3>
        <input id="edit-professor-nome" class="teacher-text-input" placeholder="Nome completo" value="${escapeHtml(state.editProfessorNome)}" />
      </div>

      <div class="aluno-modal-section">
        <h3 class="teacher-label">Professor(a) é</h3>
        <select id="edit-professor-sexo" class="teacher-text-input">
          <option value="" ${!state.editProfessorSexo ? "selected" : ""} disabled>Selecione</option>
          <option value="masculino" ${state.editProfessorSexo === "masculino" ? "selected" : ""}>Homem</option>
          <option value="feminino" ${state.editProfessorSexo === "feminino" ? "selected" : ""}>Mulher</option>
        </select>
        <p class="section-eyebrow" style="margin:4px 0 0;">Define a foto que aparece na lista de professores.</p>
      </div>

      <div class="aluno-modal-section">
        <h3 class="teacher-label">Disciplinas</h3>
        <div class="responsavel-vinculo-list">${opcoesDisciplinas}</div>
      </div>

      <div class="aluno-modal-section">
        <button type="button" class="teacher-primary-btn" data-action="salvar-edicao-professor" ${state.editProfessorSalvando ? "disabled" : ""}>${state.editProfessorSalvando ? "Salvando…" : "Salvar alterações"}</button>
        ${state.editProfessorErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(state.editProfessorErro)}</p>` : ""}
      </div>
    </div>
  </div>`;
}

/* Modal "Importar turmas" — a secretaria cola o texto copiado do PDF de
   horários (formato "TURMA DIA HORÁRIO PROFESSOR(A)", uma turma por
   linha), revisa a prévia (pode corrigir o professor casado errado, a
   disciplina, ou desmarcar linhas) e só então confirma a gravação. */
function importarTurmasModal(){
  if(!state.importTurmasModalAberto) return "";
  const escola = state.data.escolas?.[state.escolaSelecionadaId];
  const cursosDisponiveis = cursosEModalidadesDaEscola(escola?.nome || "");
  const professores = state.gestaoProfessores || [];

  const areaUploadHtml = `
    <div class="aluno-modal-section">
      <h3 class="teacher-label">Enviar o PDF da lista de turmas</h3>
      <p class="section-eyebrow" style="margin:0 0 10px;">O texto é lido aqui mesmo no navegador — o arquivo não é enviado pra nenhum servidor.</p>
      <label class="upload-dropzone${state.importTurmasLendoPdf ? " is-loading" : ""}" for="import-turmas-pdf-file">
        <span class="upload-dropzone-icon">${state.importTurmasLendoPdf ? ICONS.spinner : ICONS.upload}</span>
        <span class="upload-dropzone-text">
          <strong>${state.importTurmasLendoPdf ? "Lendo o PDF…" : (state.importTurmasArquivoNome ? state.importTurmasArquivoNome : "Toque pra escolher o PDF")}</strong>
          <span>${state.importTurmasArquivoNome && !state.importTurmasLendoPdf ? "Toque pra escolher outro arquivo" : "PDF com a lista de turmas da unidade"}</span>
        </span>
        <input type="file" id="import-turmas-pdf-file" accept="application/pdf" style="display:none;" ${state.importTurmasLendoPdf ? "disabled" : ""} />
      </label>
      ${state.importTurmasErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:10px;">${escapeHtml(state.importTurmasErro)}</p>` : ""}
    </div>`;

  let previewHtml = "";
  if(state.importTurmasPreview && state.importTurmasPreview.length){
    const linhasHtml = state.importTurmasPreview.map((linha, i) => {
      const opcoesProfessor = `<option value="" ${!linha.professorId ? "selected" : ""}>— não encontrado —</option>` +
        professores.map(p => `<option value="${escapeHtml(p.id)}" ${linha.professorId === p.id ? "selected" : ""}>${escapeHtml(p.nome)}</option>`).join("");
      const opcoesDisciplina = cursosDisponiveis.map(c => `<option value="${escapeHtml(c)}" ${linha.disciplina === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("");
      return `
      <div class="aluno-modal-resp-item" style="align-items:flex-start;flex-wrap:wrap;gap:8px;${linha.selecionada ? "" : "opacity:.5;"}">
        <label style="display:flex;gap:8px;align-items:flex-start;flex:1;min-width:220px;">
          <input type="checkbox" data-action="toggle-importar-linha" data-row="${i}" ${linha.selecionada ? "checked" : ""} style="margin-top:3px;" />
          <span>
            <span style="font-weight:600;color:var(--ink);font-size:13.5px;display:block;">${escapeHtml(linha.turmaRaw)}</span>
            <span style="color:var(--slate);font-size:12px;">${escapeHtml(linha.diaRaw)} · ${escapeHtml(linha.horarioRaw)}${!linha.professorId ? " · professor não encontrado, escolha ao lado" : ""}</span>
          </span>
        </label>
        <select class="teacher-text-input" style="width:auto;min-width:150px;" data-import-field="professorId" data-row="${i}">${opcoesProfessor}</select>
        <select class="teacher-text-input" style="width:auto;min-width:120px;" data-import-field="disciplina" data-row="${i}">${opcoesDisciplina}</select>
      </div>`;
    }).join("");
    const semProfessor = state.importTurmasPreview.filter(l => !l.professorId).length;
    previewHtml = `
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Prévia — ${state.importTurmasPreview.length} turma(s) encontradas${semProfessor ? `, ${semProfessor} sem professor casado` : ""}</h3>
        <div class="aluno-modal-resp-list">${linhasHtml}</div>
        <button type="button" class="teacher-primary-btn" style="margin-top:10px;" data-action="confirmar-importar-turmas" ${state.importTurmasSalvando ? "disabled" : ""}>${state.importTurmasSalvando ? "Importando…" : "Confirmar e criar turmas"}</button>
      </div>`;
  }

  const resultadoHtml = state.importTurmasResultado ? `
    <div class="aluno-modal-section">
      <p class="teacher-success">${state.importTurmasResultado.criadas} turma(s) criada(s).
        ${state.importTurmasResultado.puladasDuplicadas ? ` ${state.importTurmasResultado.puladasDuplicadas} já existia(m) e foram puladas.` : ""}
        ${state.importTurmasResultado.puladasSemProfessor ? ` ${state.importTurmasResultado.puladasSemProfessor} sem professor selecionado, não foram criadas.` : ""}
      </p>
    </div>` : "";

  return `
  <div class="aluno-modal-backdrop" data-action="fechar-importar-turmas-modal">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Importar turmas" data-action="noop">
      <div class="aluno-modal-head">
        <div><h2>Importar turmas</h2><p class="section-eyebrow" style="margin:2px 0 0;">${escapeHtml(escola?.nome || "")}</p></div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="fechar-importar-turmas-modal" aria-label="Fechar">${ICONS.close}</button>
      </div>
      ${areaUploadHtml}
      ${previewHtml}
      ${resultadoHtml}
    </div>
  </div>`;
}

/* Modal "Alunos vinculados a {responsável}" — checklist com todos os
   alunos da unidade, marca os já vinculados e salva a lista nova de uma
   vez (em "responsaveis" e, se o responsável já tiver login, também em
   "usuarios/{uid}" pra refletir no dashboard dele). */
function responsavelVinculoModal(){
  if(!state.respModalId) return "";
  const alunosEscola = state.gestaoAlunosEscola || [];

  const checklistHtml = state.gestaoAlunosCarregando
    ? `<p class="section-eyebrow" style="margin:6px 0;">Carregando lista de alunos…</p>`
    : alunosEscola.length === 0
      ? `<p class="section-eyebrow" style="margin:6px 0;">Nenhum aluno cadastrado nesta unidade ainda.</p>`
      : `<div class="responsavel-vinculo-list">${alunosEscola.map(a => `
          <label class="responsavel-vinculo-item">
            <input type="checkbox" data-action="toggle-resp-vinculo-aluno" data-id="${escapeHtml(a.id)}" ${state.respModalAlunosIds.includes(a.id) ? "checked" : ""} />
            <span>${escapeHtml(a.nome)}${a.turma ? ` · ${escapeHtml(a.turma)}` : ""}</span>
          </label>`).join("")}</div>`;

  // Quem já tem aluno vinculado vê só a lista curta dos vinculados; o
  // checklist com todos os alunos da unidade só abre ao clicar em "Alterar".
  const responsavelAtual = (state.gestaoResponsaveis || []).find(r => r.id === state.respModalId);
  const idsSalvos = responsavelAtual ? responsavelAtual.alunosIds : [];
  const mostrarChecklist = state.respModalEditandoVinculos || idsSalvos.length === 0;

  let vinculosHtml;
  if(mostrarChecklist){
    vinculosHtml = `
        ${checklistHtml}
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="teacher-primary-btn" style="margin-top:10px;" data-action="salvar-resp-vinculos" ${state.respModalSalvando ? "disabled" : ""}>${state.respModalSalvando ? "Salvando…" : "Salvar vínculos"}</button>
          ${idsSalvos.length > 0 ? `<button type="button" class="btn-secondary" style="margin-top:10px;" data-action="cancelar-resp-vinculos">Cancelar</button>` : ""}
        </div>`;
  } else if(state.gestaoAlunosCarregando || !state.gestaoAlunosEscola){
    vinculosHtml = `<p class="section-eyebrow" style="margin:6px 0;">Carregando alunos…</p>`;
  } else {
    const vinculados = alunosEscola.filter(a => idsSalvos.includes(a.id));
    vinculosHtml = `
        <div class="aluno-modal-resp-list">${vinculados.map(a => `
          <div class="aluno-modal-resp-item"><span style="font-weight:600;color:var(--ink);font-size:13.5px;">${escapeHtml(a.nome)}${a.turma ? ` · ${escapeHtml(a.turma)}` : ""}</span></div>`).join("") || `<p class="section-eyebrow" style="margin:6px 0;">Os alunos vinculados são de outra unidade.</p>`}</div>
        <button type="button" class="btn-secondary" style="margin-top:10px;" data-action="editar-resp-vinculos">Alterar alunos vinculados</button>`;
  }

  return `
  <div class="aluno-modal-backdrop" data-action="fechar-responsavel-modal">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Alunos vinculados ao responsável" data-action="noop">
      <div class="aluno-modal-head">
        <div><h2>${escapeHtml(state.respModalNome)}</h2></div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="fechar-responsavel-modal" aria-label="Fechar">${ICONS.close}</button>
      </div>

      <div class="aluno-modal-section">
        <h3 class="teacher-label">Dados do responsável</h3>
        <label class="teacher-label" for="resp-modal-nome" style="display:block;">Nome</label>
        <input id="resp-modal-nome" class="teacher-text-input" placeholder="Nome completo" value="${escapeHtml(state.respModalNomeInput)}" />
        <label class="teacher-label" for="resp-modal-parentesco" style="display:block;margin-top:10px;">Parentesco</label>
        ${parentescoSelectHtml("resp-modal-parentesco", state.respModalParentesco)}
        <label class="teacher-label" for="resp-modal-contato" style="display:block;margin-top:10px;">Contato (WhatsApp ou e-mail)</label>
        <input id="resp-modal-contato" class="teacher-text-input" placeholder="(46) 99999-9999" value="${escapeHtml(state.respModalContato)}" />
        <label class="teacher-label" for="resp-modal-email" style="display:block;margin-top:10px;">E-mail de acesso</label>
        <input id="resp-modal-email" type="email" class="teacher-text-input" placeholder="E-mail" value="${escapeHtml(state.respModalEmail)}" />
        ${(state.gestaoResponsaveis || []).find(r => r.id === state.respModalId)?.uid
          ? `<p class="section-eyebrow" style="margin:4px 0 0;">Este responsável já tem login. Trocar o e-mail aqui também troca o login dele.</p>`
          : `<p class="section-eyebrow" style="margin:4px 0 0;">Sem login ainda: o e-mail fica só registrado no cadastro.</p>`}
        <button type="button" class="teacher-primary-btn" style="margin-top:10px;" data-action="salvar-resp-dados" ${state.respModalDadosSalvando ? "disabled" : ""}>${state.respModalDadosSalvando ? "Salvando…" : "Salvar dados"}</button>
        ${state.respModalDadosErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(state.respModalDadosErro)}</p>` : ""}
        ${state.respModalDadosMsg ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(state.respModalDadosMsg)}</p>` : ""}
      </div>

      <div class="aluno-modal-section">
        <h3 class="teacher-label">Alunos vinculados</h3>
        ${vinculosHtml}
        ${state.respModalErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(state.respModalErro)}</p>` : ""}
        ${state.respModalMensagem ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(state.respModalMensagem)}</p>` : ""}
      </div>
    </div>
  </div>`;
}

/* Aba "Meu perfil" da equipe administrativa: cartão de identificação
   (foto, nome, e-mail, unidades), dados e senha, atalhos (Senhas & acessos,
   suporte) e o catálogo de manuais agrupado por assunto. */
function manuaisAgrupadosHtml(publico = "instituicao"){
  const ehProf = publico === "professor";
  const catalogo = ehProf ? MANUAIS_INSTITUICAO.filter(m => m.professor) : MANUAIS_INSTITUICAO;
  return MANUAIS_CATEGORIAS.map(cat => {
    const itens = catalogo.filter(m => m.categoria === cat.key);
    if(!itens.length) return "";
    const aberto = !!state.manuaisAbertos[cat.key];
    const descCat = (ehProf && cat.descricaoProfessor) || cat.descricao;
    const cards = itens.map(m => {
      const pronto = !!(m.url && m.url !== "#");
      const tag = `<span class="manual-tag manual-tag-${escapeHtml(m.tipo)}">${escapeHtml(MANUAIS_TIPOS[m.tipo] || "Guia")}</span>`;
      const miolo = `
        <span class="manual-item-icon">${ICONS[cat.icon] || ICONS.clipboard}</span>
        <span class="manual-item-text">
          <span class="manual-item-title">${escapeHtml(m.titulo)}</span>
          <span class="manual-item-desc">${escapeHtml(m.descricao)}</span>
          <span class="manual-item-meta">${tag}${pronto ? "" : `<span class="manual-tag manual-tag-breve">Em breve</span>`}</span>
        </span>`;
      return pronto
        ? `<a class="manual-item" href="${escapeHtml(m.url)}" target="_blank" rel="noopener">${miolo}${ICONS.chevronRight}</a>`
        : `<div class="manual-item manual-item-breve">${miolo}</div>`;
    }).join("");
    return `
      <section class="manual-grupo ${aberto ? "aberto" : ""}">
        <button type="button" class="manual-grupo-head manual-grupo-toggle" data-action="toggle-manual-grupo" data-key="${escapeHtml(cat.key)}" aria-expanded="${aberto}">
          <span class="manual-grupo-icon">${ICONS[cat.icon] || ICONS.clipboard}</span>
          <div>
            <h3>${escapeHtml(cat.titulo)} <span class="manual-grupo-count">${itens.length}</span></h3>
            <p>${escapeHtml(descCat)}</p>
          </div>
          <span class="manual-grupo-chevron">${ICONS.chevronRight}</span>
        </button>
        ${aberto ? `<div class="card flush manual-list">${cards}</div>` : ""}
      </section>`;
  }).join("");
}

/* Sub-abas de "Meu perfil" (secretaria e professor). */
function perfilSubNavHtml(abas){
  const ativa = abas.some(a => a.key === state.perfilSubTab) ? state.perfilSubTab : abas[0].key;
  return `<div class="subtab-bar">${abas.map(t => `
    <button type="button" class="subtab-btn ${ativa === t.key ? "active" : ""}" data-action="set-perfil-subtab" data-key="${t.key}">
      ${t.icon}<span>${t.label}</span>
    </button>`).join("")}</div>`;
}

function perfilSubTabAtiva(abas){
  return abas.some(a => a.key === state.perfilSubTab) ? state.perfilSubTab : abas[0].key;
}

function perfilSenhaCardHtml(notaRodape){
  return `
    <div class="management-card management-card-wide">
      <h3>${ICONS.shield} Trocar minha senha</h3>
      <p>Confirme a senha atual e escolha a nova. A troca vale na hora.</p>
      <div style="max-width:420px;">
        <input id="perfil-senha-atual" type="password" class="teacher-text-input" placeholder="Senha atual" autocomplete="current-password" />
        <input id="perfil-senha-nova" type="password" class="teacher-text-input" placeholder="Nova senha (mín. 6 caracteres)" autocomplete="new-password" />
        <input id="perfil-senha-confirma" type="password" class="teacher-text-input" placeholder="Repita a nova senha" autocomplete="new-password" />
        <button class="teacher-primary-btn" data-action="trocar-minha-senha" ${state.perfilSenhaTrocando ? "disabled" : ""}>${state.perfilSenhaTrocando ? "Salvando…" : "Salvar nova senha"}</button>
      </div>
      ${state.perfilSenhaErro ? `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin-top:8px;">${escapeHtml(state.perfilSenhaErro)}</p>` : ""}
      ${state.perfilSenhaMensagem ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(state.perfilSenhaMensagem)}</p>` : ""}
      <p class="section-eyebrow" style="margin-top:12px;">${notaRodape}</p>
    </div>`;
}

function perfilInstituicaoView(school){
  const nome = (state.perfil?.nome || "").trim();
  const email = state.authUser?.email || "—";

  const escolasVinculadas = Object.values(state.data.escolas || {}).map(e => e.nome).filter(Boolean);
  const chipsEscolas = (escolasVinculadas.length ? escolasVinculadas : [school?.nome || "—"])
    .map(n => `<span class="perfil-chip">${ICONS.pinSmall} ${escapeHtml(n)}</span>`).join("");

  const totalManuais = MANUAIS_INSTITUICAO.length;
  const prontos = MANUAIS_INSTITUICAO.filter(m => m.url && m.url !== "#").length;

  const abas = [
    { key: "dados", label: "Meus dados", icon: ICONS.user },
    { key: "senha", label: "Trocar minha senha", icon: ICONS.key },
    { key: "ficha", label: "Minha ficha", icon: ICONS.shield },
    { key: "manuais", label: "Manuais e materiais", icon: ICONS.book },
  ];
  const ativa = perfilSubTabAtiva(abas);

  let corpo = "";
  if(ativa === "dados"){
    corpo = `
      <div class="management-card management-card-wide">
        <h3>${ICONS.user} Meus dados</h3>
        <p>Como seu nome aparece para o resto da equipe e da escola.</p>
        <div style="max-width:420px;">
          <label class="teacher-label" for="profile-name-input">Nome completo</label>
          <input id="profile-name-input" class="teacher-text-input" placeholder="Seu nome completo" value="${escapeHtml(state.perfilNomeInput || "")}" />
          <button class="teacher-primary-btn" data-action="save-profile-name" ${state.perfilNomeSalvando ? "disabled" : ""}>${state.perfilNomeSalvando ? "Salvando…" : (nome ? "Atualizar nome" : "Salvar nome")}</button>
        </div>
        ${state.perfilNomeErro ? `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin-top:8px;">${escapeHtml(state.perfilNomeErro)}</p>` : ""}
        <dl class="perfil-dados">
          <div><dt>E-mail de acesso</dt><dd>${escapeHtml(email)}</dd></div>
          <div><dt>Tipo de acesso</dt><dd>Equipe administrativa</dd></div>
        </dl>
      </div>

      <div class="perfil-atalhos">
        <div class="perfil-atalho">
          <span class="perfil-atalho-icon">${ICONS.key}</span>
          <div class="perfil-atalho-texto">
            <strong>Senhas da escola</strong>
            <span>Trocar senha de aluno, professor ou responsável, ou excluir um cadastro.</span>
          </div>
          <button class="teacher-primary-btn" data-action="ir-para-acessos">Abrir</button>
        </div>
        <div class="perfil-atalho">
          <span class="perfil-atalho-icon">${ICONS.lifebuoy}</span>
          <div class="perfil-atalho-texto">
            <strong>Suporte técnico</strong>
            <span>Erro na tela, acesso travado ou dado que não salva? WhatsApp ou ${escapeHtml(SUPORTE_TECNICO.email)}.</span>
          </div>
          <button class="teacher-primary-btn" data-action="whatsapp-suporte">WhatsApp</button>
        </div>
      </div>`;
  } else if(ativa === "senha"){
    corpo = perfilSenhaCardHtml("Esqueceu a senha atual? Não mandamos link por e-mail — fale com o suporte (aba “Meus dados”).");
  } else if(ativa === "ficha"){
    corpo = fichaFormCardHtml();
  } else {
    corpo = `
      <div class="manuais-cabecalho">
        <h2 class="section-title">Manuais e materiais de apoio</h2>
        <span class="manuais-progresso">${prontos} de ${totalManuais} prontos</span>
      </div>
      <p class="section-eyebrow">Guias para o dia a dia da equipe. Toque em um assunto para ver os guias. Os marcados como "Em breve" ainda serão produzidos.</p>
      ${manuaisAgrupadosHtml()}`;
  }

  return `
    <h2 class="section-title">Meu perfil</h2>
    <p class="section-eyebrow">Seus dados de acesso, ficha pessoal e materiais de apoio da equipe.</p>

    <section class="perfil-hero">
      <div class="perfil-hero-foto">${avatarHtml(fotoSecretariaDaEscola(school), iniciaisDoNome(nome || "Equipe"), "avatar-foto-perfil")}</div>
      <div class="perfil-hero-info">
        <span class="perfil-hero-badge">Equipe administrativa</span>
        <h2>${nome ? escapeHtml(nome) : "Adicione seu nome"}</h2>
        <p>${escapeHtml(email)}</p>
        <div class="perfil-chips">${chipsEscolas}</div>
      </div>
    </section>

    ${perfilSubNavHtml(abas)}
    ${corpo}`;
}

/* Troca o tipo de cadastro em Gestão > Criar cadastro (aluno, responsável,
   professor, equipe). Usado pelos botões de tipo. */
/* Gera sozinho o e-mail de acesso e a senha provisória do formulário
   "Criar cadastro" (Gestão). Aluno e responsável usam o mesmo padrão dos
   contratos (nome.sobrenome@alunoeduca.app / @responsaveleduca.app, pulando
   os já usados na unidade). Professor e equipe usam e-mail próprio, então
   só a senha é gerada pra eles. Nunca sobrescreve o que a secretaria
   digitou, a menos que `novoLogin` seja true (botão "Gerar outro"). */
function sugerirAcessoNovoUsuario({ novoLogin = false } = {}){
  const role = state.novoUsuarioRole;
  if(role === "aluno" && ehTurmaDeRecreacao(state.novoUsuarioTurma)) return;
  const nome = (state.novoUsuarioNome || "").trim();
  const dominio = role === "aluno" ? DOMINIO_ALUNO : role === "responsavel" ? DOMINIO_RESPONSAVEL : "";

  if(dominio && nome && (novoLogin || !state.novoUsuarioEmailManual)){
    const usados = emailsUsadosDaUnidade();
    if(novoLogin && state.novoUsuarioEmail) usados.push(state.novoUsuarioEmail);
    state.novoUsuarioEmail = escolherEmailLivre(nome, dominio, usados);
    state.novoUsuarioEmailManual = false;
  }
  if(novoLogin || !state.novoUsuarioSenha){
    state.novoUsuarioSenha = senhaProvisoria();
  }
}

async function mudarPapelNovoUsuario(papel){
  state.novoUsuarioRole = papel;
  state.instituicaoErro = "";
  // cada tipo tem seu domínio de login: recomeça e gera de novo
  state.novoUsuarioEmail = "";
  state.novoUsuarioSenha = "";
  state.novoUsuarioEmailManual = false;
  sugerirAcessoNovoUsuario();
  if(papel === "responsavel" && state.escolaSelecionadaId){
    await carregarAlunosParaVinculo(state.escolaSelecionadaId);
  }
  if((papel === "professor" || papel === "instituicao") && state.novoUsuarioEscolasIds.length === 0 && state.escolaSelecionadaId){
    // começa marcado só na unidade atual; a secretaria desmarca/marca
    // outras se o professor também der aula nelas.
    state.novoUsuarioEscolasIds = [state.escolaSelecionadaId];
  }
  render();
}

async function carregarAlunosParaVinculo(escolaId){
  state.gestaoAlunosCarregando = true;
  render();
  try {
    const q = query(collection(db, "alunos"), where("escolaId", "==", escolaId));
    const snaps = await getDocs(q);
    state.gestaoAlunosEscola = snaps.docs.map(d => ({ id: d.id, nome: d.data().nome || "", turma: d.data().turma || "" }));
  } catch(err){
    state.gestaoAlunosEscola = [];
    state.instituicaoErro = "Não foi possível carregar a lista de alunos para vincular. Tente de novo.";
  } finally {
    state.gestaoAlunosCarregando = false;
    render();
  }
}

/* Carrega professores e responsáveis da unidade selecionada, pra aba
   aba "Professores" (e também "Responsáveis", que usa os mesmos dados). Também garante que a lista de
   alunos da unidade (gestaoAlunosEscola) esteja disponível, já que os
   dois modais (turmas do professor / vínculos do responsável) precisam
   dela para montar os checklists. */
async function carregarEquipeDaEscola(escolaId){
  state.gestaoEquipeCarregando = true;
  state.gestaoEquipeErro = "";
  render();
  try {
    // Professores em mais de uma escola são resolvidos via a coleção
    // "escolaProfessores" (um doc por par escola+professor, ver
    // criarUsuarioNaInstituicao) — consulta de igualdade simples, que a
    // regra de segurança consegue confirmar sem recusar a consulta
    // inteira (o antigo "array-contains" em cima de "escolasIds" era
    // negado pelo Firestore quando combinado com o get() da regra;
    // permission-denied mesmo com professor/dados corretos).
    // A consulta legada em "usuarios.escolaId" continua aqui só como
    // fallback pra professores cadastrados ANTES dessa migração e que
    // ainda não têm doc em "escolaProfessores" — depois de rodar a
    // migração (ver MIGRACAO.md), dá pra remover esse fallback.
    const qVinculos = query(collection(db, "escolaProfessores"), where("escolaId", "==", escolaId));
    const qProfLegado = query(collection(db, "usuarios"), where("role", "==", "professor"), where("escolaId", "==", escolaId));
    const qResp = query(collection(db, "responsaveis"), where("escolaId", "==", escolaId));

    // Usa allSettled (em vez de Promise.all) de propósito: assim, se UMA
    // das consultas for negada pelas regras do Firestore, as outras ainda
    // carregam normalmente — antes, uma negada derrubava as três juntas e
    // a mensagem de erro não dizia qual delas era a culpada. Cada consulta
    // também loga separadamente no console (F12), com o nome dela e o
    // err.code, pra dar pra apontar o dedo pra regra certa direto.
    const tarefasExtras = [];
    if(!state.gestaoAlunosEscola) tarefasExtras.push(carregarAlunosParaVinculo(escolaId));

    const [vinculosR, profLegadoR, respR] = await Promise.allSettled([
      getDocs(qVinculos), getDocs(qProfLegado), getDocs(qResp),
    ]);
    await Promise.allSettled(tarefasExtras);

    [
      ["escolaProfessores", vinculosR],
      ["usuarios (escolaId legado)", profLegadoR],
      ["responsaveis", respR],
    ].forEach(([nome, resultado]) => {
      if(resultado.status === "rejected"){
        console.error(`Consulta "${nome}" negada:`, resultado.reason?.code, resultado.reason);
      }
    });

    // Junta os dois jeitos de achar professor (vínculo novo + fallback
    // legado) sem duplicar, indexando pelo uid do PROFESSOR (não pelo id
    // do documento de vínculo, que é "escolaId_uid").
    const profPorUid = new Map();
    if(vinculosR.status === "fulfilled"){
      vinculosR.value.docs.forEach(d => {
        const dados = d.data();
        if(dados.professorId) profPorUid.set(dados.professorId, {
          id: dados.professorId,
          nome: dados.nome || "Professor(a)",
          email: dados.email || "",
          sexo: dados.sexo || "",
          disciplinas: Array.isArray(dados.disciplinas) ? dados.disciplinas : [],
        });
      });
    }
    if(profLegadoR.status === "fulfilled"){
      profLegadoR.value.docs.forEach(d => {
        if(!profPorUid.has(d.id)) profPorUid.set(d.id, {
          id: d.id,
          nome: d.data().nome || "Professor(a)",
          email: d.data().email || "",
          sexo: d.data().sexo || "",
          disciplinas: Array.isArray(d.data().disciplinas) ? d.data().disciplinas : [],
        });
      });
    }
    state.gestaoProfessores = Array.from(profPorUid.values());

    // Aniversário e telefone vêm da ficha pessoal (usuarios/{uid}.ficha) —
    // alimentam a aba "Aniversários". Falha de um não derruba os outros.
    await Promise.allSettled(state.gestaoProfessores.map(async (p) => {
      try {
        const snap = await getDoc(doc(db, "usuarios", p.id));
        const ficha = (snap.exists() && snap.data().ficha) || {};
        p.nascimento = typeof ficha.nascimento === "string" ? ficha.nascimento : "";
        p.telefone = typeof ficha.telefone === "string" ? ficha.telefone : "";
      } catch(_e){ p.nascimento = ""; p.telefone = ""; }
    }));

    state.gestaoResponsaveis = respR.status === "fulfilled"
      ? respR.value.docs.map(d => ({
          id: d.id,
          nome: d.data().nome || "Responsável",
          contato: d.data().contato || "",
          email: d.data().email || "",
          alunosIds: Array.isArray(d.data().alunosIds) ? d.data().alunosIds : [],
          uid: d.data().uid || null,
          parentesco: d.data().parentesco || "",
          acessoEnviadoEm: d.data().acessoEnviadoEm || "",
        }))
      : [];

    // Monta a mensagem de erro só com o que de fato falhou, citando a
    // consulta pelo nome — em vez do "não foi possível carregar" genérico
    // de antes, que escondia qual das três estava sendo negada.
    const falhas = [
      vinculosR.status === "rejected" ? { nome: "professores (vínculos)", err: vinculosR.reason } : null,
      profLegadoR.status === "rejected" ? { nome: "professores (escolaId legado)", err: profLegadoR.reason } : null,
      respR.status === "rejected" ? { nome: "responsáveis", err: respR.reason } : null,
    ].filter(Boolean);

    if(falhas.length > 0){
      const temIndiceFaltando = falhas.some(f => f.err?.code === "failed-precondition");
      const dicaIndice = temIndiceFaltando
        ? " O Firestore precisa de um índice composto pra essa busca — abra o console do navegador (F12), procure o link que ele imprimiu (\"...create it here...\") e clique em \"Criar índice\"; depois de alguns minutos, tente de novo."
        : "";
      const listaFalhas = falhas.map(f => `${f.nome}${f.err?.code ? ` (${f.err.code})` : ""}`).join(", ");
      state.gestaoEquipeErro = `Não foi possível carregar: ${listaFalhas}.${dicaIndice}`;
    } else {
      state.gestaoEquipeErro = "";
    }
    state.gestaoEquipeEscolaId = escolaId;
  } catch(err){
    state.gestaoProfessores = [];
    state.gestaoResponsaveis = [];
    console.error("Erro inesperado ao carregar professores/responsáveis:", err);
    state.gestaoEquipeErro = `Não foi possível carregar professores e responsáveis agora${err.code ? ` (${err.code})` : ""}.`;
  } finally {
    state.gestaoEquipeCarregando = false;
    render();
  }
}

/* Carrega as turmas (coleção "turmas") já vinculadas a um professor
   específico — usado ao abrir o modal "Turmas de {professor}". */
async function carregarTurmasDoProfessorGestao(professorId){
  state.profTurmasModalCarregando = true;
  state.profTurmasModalErro = "";
  render();
  try {
    // As regras de segurança do Firestore (ver DATABASE.md / firestore.rules)
    // só conseguem confirmar a permissão da instituição em "turmas" se a
    // consulta filtrar por "escolaId ==" também — sem isso, o Firestore não
    // consegue provar estaticamente que TODOS os resultados pertencem à
    // escola da instituição logada, e recusa a consulta inteira com
    // "permission-denied" (mesmo que os documentos, um a um, passassem na
    // regra). Filtrar pelas duas igualdades (professorId E escolaId) não
    // precisa de índice composto — o Firestore combina os dois índices
    // automáticos normalmente.
    const q = query(
      collection(db, "turmas"),
      where("professorId", "==", professorId),
      where("escolaId", "==", state.escolaSelecionadaId),
    );
    const snaps = await getDocs(q);
    state.profTurmasModalTurmas = snaps.docs.map(d => ({ id: d.id, ...d.data(), alunos: d.data().alunos || [] })).filter(t => !t.arquivada);
  } catch(err){
    state.profTurmasModalTurmas = [];
    // Loga o código de verdade (F12 no navegador) — "permission-denied" aqui
    // costuma ser a regra de segurança do Firestore pra "turmas" negando a
    // consulta; "failed-precondition" é índice composto faltando (o console
    // do navegador imprime um link "...create it here..." pra criar).
    console.error("Erro ao carregar turmas do professor:", err?.code, err);
    const dica = err?.code === "failed-precondition"
      ? " O Firestore está pedindo um índice pra essa busca — abra o console do navegador (F12) e clique no link que ele imprimiu (\"...create it here...\")."
      : err?.code === "permission-denied"
        ? " As regras de segurança do Firestore estão bloqueando essa consulta na coleção \"turmas\" — vale revisar se elas permitem `list` filtrando por professorId pra quem é da equipe da escola."
        : "";
    state.profTurmasModalErro = `Não foi possível carregar as turmas deste professor agora${err?.code ? ` (${err.code})` : ""}.${dica}`;
  } finally {
    state.profTurmasModalCarregando = false;
    render();
  }
}

/* Carrega os alunos de uma escola direto da coleção `alunos` (com o id de
   verdade do documento), usado pela aba "Alunos" da instituição. O array
   escolas/{id}.alunos guarda só um resumo (nome+turma) sem id, então não dá
   pra abrir/editar/excluir a partir dele — por isso a lista real é buscada
   aqui, do mesmo jeito que carregarAlunosParaVinculo já faz. */
async function carregarAlunosDaInstituicao(escolaId){
  state.instAlunosCarregando = true;
  state.instAlunosErro = "";
  render();
  try {
    const q = query(collection(db, "alunos"), where("escolaId", "==", escolaId));
    const snaps = await getDocs(q);
    state.instAlunos = snaps.docs.map(d => normalizeAluno(d.id, d.data()));
    state.instAlunosEscolaId = escolaId;
  } catch(err){
    state.instAlunos = [];
    state.instAlunosErro = "Não foi possível carregar a lista de alunos. Tente de novo.";
  } finally {
    state.instAlunosCarregando = false;
    render();
  }
}

/* Turmas de verdade da escola (coleção "turmas"), usadas na aba "Turmas".
   Antes essa aba lia de school.turmas, um array estático que vinha dentro
   do próprio documento da escola e nunca era atualizado — turmas criadas
   ou importadas pela aba "Professores" (que gravam na coleção "turmas")
   não apareciam aqui. Uma única igualdade (escolaId ==) não precisa de
   índice composto no Firestore. */
async function carregarTurmasDaInstituicao(escolaId){
  state.instTurmasCarregando = true;
  state.instTurmasErro = "";
  render();
  try {
    const q = query(collection(db, "turmas"), where("escolaId", "==", escolaId));
    const snaps = await getDocs(q);
    const todasAsTurmas = snaps.docs.map(d => ({ id: d.id, ...d.data(), alunos: d.data().alunos || [] }));
    state.instTurmas = todasAsTurmas.filter(t => !t.arquivada);
    state.instTurmasArquivadas = todasAsTurmas.filter(t => t.arquivada);
    state.instTurmasEscolaId = escolaId;
  } catch(err){
    state.instTurmas = [];
    console.error("Erro ao carregar turmas da instituição:", err?.code, err);
    state.instTurmasErro = "Não foi possível carregar as turmas agora. Tente de novo.";
  } finally {
    state.instTurmasCarregando = false;
    render();
    limparTurmasInativas(escolaId);   // sem Cloud Functions: a limpeza roda aqui, quando a secretaria abre as turmas
  }
}

/* Carrega as turmas da unidade só se ainda não estiverem em memória —
   usado pelas telas que precisam do seletor de turma (ficha do aluno,
   contrato, importação de contratos). */
function garantirTurmasDaUnidade(){
  const escolaId = state.escolaSelecionadaId;
  if(!escolaId) return;
  if((state.instTurmas === null || state.instTurmasEscolaId !== escolaId) && !state.instTurmasCarregando){
    carregarTurmasDaInstituicao(escolaId);
  }
}

/* Turmas em que um aluno já está. A turma guarda só o NOME dos alunos
   (turmas/{id}.alunos: [nomes] — é assim que a chamada e o calendário
   os enxergam), então a comparação é por nome sem acento/maiúscula. */
function turmasDoAluno(nome){
  const alvo = normalizarNome(nome);
  return (state.instTurmas || []).filter(t => (t.alunos || []).some(n => normalizarNome(n) === alvo));
}

/* Coloca o aluno na turma. Devolve "ja-estava" se já constava (não grava
   nada) ou "ok". arrayUnion evita duplicar e não mexe no resto do
   documento da turma (professor, horário, etc.). */
async function vincularAlunoNaTurma(nome, turmaId){
  const nomeLimpo = String(nome || "").trim();
  const turma = (state.instTurmas || []).find(t => t.id === turmaId);
  const alvo = normalizarNome(nomeLimpo);
  if(turma && (turma.alunos || []).some(n => normalizarNome(n) === alvo)) return "ja-estava";
  await updateDoc(doc(db, "turmas", turmaId), { alunos: arrayUnion(nomeLimpo) });
  if(turma) turma.alunos = [...(turma.alunos || []), nomeLimpo];
  return "ok";
}

/* Tira o aluno da turma. arrayRemove precisa do valor exato que está
   gravado, então removemos a grafia que a própria turma tem. */
async function desvincularAlunoDaTurma(nome, turmaId){
  const turma = (state.instTurmas || []).find(t => t.id === turmaId);
  if(!turma) return;
  const alvo = normalizarNome(nome);
  const gravados = (turma.alunos || []).filter(n => normalizarNome(n) === alvo);
  if(!gravados.length) return;
  await updateDoc(doc(db, "turmas", turmaId), { alunos: arrayRemove(...gravados) });
  turma.alunos = (turma.alunos || []).filter(n => normalizarNome(n) !== alvo);
}

/* Troca o nome do aluno nos lugares que guardam o NOME (e não o id):
   a lista da turma (turmas.alunos), o resumo da escola, o login
   (usuarios/{uid}.nome) e o alunoKey/alunoNome dos registros que o
   aluno/responsável lê (presenças, notas, certificados, boletim).
   Tudo isso depois do nome principal já ter sido salvo em alunos/{id};
   o que falhar aqui só é registrado no console, sem travar a edição.
   Obs.: as chamadas antigas dentro de registrosAula/atividades
   (mapas indexados pelo nome) continuam com o nome antigo. */
async function propagarNovoNomeDoAluno(aluno, nomeAntigo, nomeNovo){
  const escolaId = state.escolaSelecionadaId;
  const alvo = normalizarNome(nomeAntigo);

  // 1) Turmas: troca a grafia antiga pela nova mantendo a posição.
  const turmas = (state.instTurmas || []).filter(t => (t.alunos || []).some(n => normalizarNome(n) === alvo));
  await Promise.all(turmas.map(async t => {
    const novaLista = (t.alunos || []).map(n => normalizarNome(n) === alvo ? nomeNovo : n);
    try {
      await updateDoc(doc(db, "turmas", t.id), { alunos: novaLista });
      t.alunos = novaLista;
    } catch(e){ console.warn("Não consegui atualizar o nome na turma", t.id, e?.code || e); }
  }));

  // 2) Resumo da escola (escolas/{id}.alunos: [{ nome, turma }])
  try {
    await updateDoc(doc(db, "escolas", escolaId), { alunos: arrayRemove({ nome: nomeAntigo, turma: aluno.turma }) });
    await updateDoc(doc(db, "escolas", escolaId), { alunos: arrayUnion({ nome: nomeNovo, turma: aluno.turma }) });
  } catch(e){ console.warn("Não consegui atualizar o resumo da escola:", e?.code || e); }

  // 3) Login do aluno
  try {
    const uid = aluno.uid || await descobrirUidDoAluno(aluno.id);
    if(uid) await updateDoc(doc(db, "usuarios", uid), { nome: nomeNovo });
  } catch(e){ console.warn("Não consegui atualizar o nome no login:", e?.code || e); }

  // 4) Registros que o aluno/responsável lê pela chave "escolaId:nome"
  const chaveAntiga = chaveAluno(escolaId, nomeAntigo);
  const chaveNova = chaveAluno(escolaId, nomeNovo);
  for(const colecao of ["presencasAluno", "notasAluno", "certificadosAluno", "boletinsIngles"]){
    try {
      const snap = await getDocs(query(collection(db, colecao), where("escolaId", "==", escolaId), where("alunoKey", "==", chaveAntiga)));
      await Promise.all(snap.docs.map(d => updateDoc(d.ref, { alunoKey: chaveNova, alunoNome: nomeNovo })));
    } catch(e){ console.warn(`Não consegui atualizar ${colecao}:`, e?.code || e); }
  }
}

/* Frequência real de cada turma, calculada em cima da chamada que os
   professores já fizeram (coleção "registrosAula" — um documento por
   turma por dia, com `presencas: { [nomeAluno]: "presente"|"falta"|
   "justificada" }`). Antes a aba "Estatísticas" só mostrava um número
   de frequência estático (digitado direto no documento da escola);
   agora ele é a média de presença de verdade, dia a dia.
   Observação: isso traz TODOS os registros de chamada da escola numa
   query só (só dá pra filtrar por escolaId, que é o que as regras do
   Firestore exigem — ver o comentário em carregarTurmasDoProfessorGestao
   sobre isso). Pra uma escola pequena isso é tranquilo; se a lista de
   chamadas crescer muito ao longo dos anos, vale limitar por um período
   (ex.: só o mês atual) usando um índice composto (escolaId + data). */
async function carregarFrequenciaDaInstituicao(escolaId){
  state.instFrequenciaCarregando = true;
  state.instFrequenciaErro = "";
  render();
  try {
    const q = query(collection(db, "registrosAula"), where("escolaId", "==", escolaId));
    const snaps = await getDocs(q);
    const hoje = dataDeHojeISO();
    const porTurma = {};
    snaps.forEach(doc => {
      const dados = doc.data();
      const turmaId = dados.turmaId;
      if(!turmaId) return;
      if(!porTurma[turmaId]){
        porTurma[turmaId] = { presentesTotal: 0, totalRegistros: 0, presentesHoje: 0, totalHoje: 0, temRegistroHoje: false };
      }
      const valores = Object.values(dados.presencas || {});
      const presentesDoDia = valores.filter(v => v === "presente").length;
      porTurma[turmaId].presentesTotal += presentesDoDia;
      porTurma[turmaId].totalRegistros += valores.length;
      if(dados.data === hoje){
        porTurma[turmaId].presentesHoje = presentesDoDia;
        porTurma[turmaId].totalHoje = valores.length;
        porTurma[turmaId].temRegistroHoje = true;
      }
    });
    Object.values(porTurma).forEach(t => {
      t.frequencia = t.totalRegistros ? Math.round((t.presentesTotal / t.totalRegistros) * 100) : null;
    });
    state.instFrequencia = porTurma;
    state.instFrequenciaEscolaId = escolaId;
  } catch(err){
    console.error("Erro ao carregar frequência das turmas:", err?.code, err);
    state.instFrequencia = {};
    state.instFrequenciaErro = "Não foi possível carregar a frequência das turmas agora.";
  } finally {
    state.instFrequenciaCarregando = false;
    render();
  }
}

/* ---------------- SECRETARIA > RELATÓRIO DO DIA ----------------
   Pra cada aula prevista no dia (horário fixo + remarcações, sem as
   canceladas), mostra se o professor fez a chamada, o conteúdo, quem
   faltou e a observação da aula. Lê `registrosAula` do dia da unidade
   (escolaId + data, só igualdades — não precisa de índice composto). */
function relSomarDias(iso, n){
  const [a, m, d] = iso.split("-").map(Number);
  const dt = new Date(a, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function relDataExtenso(iso){
  const [a, m, d] = iso.split("-").map(Number);
  const t = new Date(a, m - 1, d).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function historicoChamadaInstituicaoView(){
  const H=state.histChamada, turmas=state.instTurmas||[];
  if(!H.data) H.data=dataDeHojeISO();
  const turma=turmas.find(t=>t.id===H.turmaId);
  const listaAlunos=H.carregada&&turma?(turma.alunos||[]).map(nome=>{
    const status=H.presencas[nome]||"presente";
    return `<div class="attendance-row"><div class="attendance-student"><strong>${escapeHtml(nome)}</strong></div><div class="attendance-actions"><button class="attendance-btn ${status==="presente"?"active present":""}" data-action="hist-chamada-presenca" data-aluno="${escapeHtml(nome)}" data-status="presente">Presente</button><button class="attendance-btn ${status==="falta"?"active absent":""}" data-action="hist-chamada-presenca" data-aluno="${escapeHtml(nome)}" data-status="falta">Falta</button><button class="attendance-btn ${status==="justificada"?"active justified":""}" data-action="hist-chamada-presenca" data-aluno="${escapeHtml(nome)}" data-status="justificada">Justificada</button></div></div>`;
  }).join(""):"";
  return `<h2 class="section-title">Registrar histórico de chamada</h2><p class="section-eyebrow">A secretaria pode registrar chamadas com mais de ${CHAMADA_PRAZO_DIAS} dias quando o professor solicitar, e também as de antes de uma transferência de turma. Confira a turma e a data antes de salvar.</p>
    <div class="teacher-panel"><div class="hist-chamada-form"><label>Data da aula<input id="hist-chamada-data" class="teacher-text-input" type="date" max="${dataDeHojeISO()}" value="${escapeHtml(H.data)}"></label><label>Turma<select id="hist-chamada-turma" class="teacher-text-input"><option value="">Selecione uma turma</option>${turmas.map(t=>`<option value="${escapeHtml(t.id)}" ${H.turmaId===t.id?"selected":""}>${escapeHtml(t.nome)} · ${escapeHtml(t.disciplina||"")}</option>`).join("")}</select></label><button type="button" class="teacher-primary-btn" data-action="hist-chamada-carregar" ${H.carregando||!turmas.length?"disabled":""}>${H.carregando?"Carregando…":"Abrir chamada"}</button></div>
    ${!turmas.length?`<p class="section-eyebrow">${state.instTurmasCarregando?"Carregando turmas…":"Nenhuma turma encontrada nesta unidade."}</p>`:""}
    ${H.erro?`<p class="teacher-error">${escapeHtml(H.erro)}</p>`:""}${H.mensagem?`<p class="hist-chamada-mensagem">${escapeHtml(H.mensagem)}</p>`:""}
    ${H.carregada&&turma?`<div class="hist-chamada-corpo"><h3>${escapeHtml(turma.nome)} · ${escapeHtml(formatarDataBr(H.data))}</h3><p class="section-eyebrow">Professor responsável nesta data: ${escapeHtml((()=>{const r=professorDaTurmaNaData(turma,H.data);return (state.gestaoProfessores||[]).find(p=>p.id===r.professorId)?.nome||r.professorNome||"não identificado";})())}</p><label>Conteúdo trabalhado<textarea id="hist-chamada-conteudo" class="teacher-text-input" rows="3" placeholder="Informe o conteúdo da aula">${escapeHtml(H.conteudo)}</textarea></label><h4>Presença dos alunos</h4><div class="attendance-list">${listaAlunos||`<p class="section-eyebrow">A turma não tem alunos vinculados.</p>`}</div><label>Observação da aula (opcional)<textarea id="hist-chamada-observacao" class="teacher-text-input" rows="3">${escapeHtml(H.observacao)}</textarea></label><button type="button" class="teacher-primary-btn" data-action="hist-chamada-salvar" ${H.salvando?"disabled":""}>${H.salvando?"Salvando…":"Salvar chamada histórica"}</button></div>`:""}</div>`;
}

async function abrirChamadaHistoricaInstituicao(){
  const H=state.histChamada; H.data=document.getElementById("hist-chamada-data")?.value||""; H.turmaId=document.getElementById("hist-chamada-turma")?.value||""; H.erro=""; H.mensagem="";
  const turma=(state.instTurmas||[]).find(t=>t.id===H.turmaId);
  if(!H.data||H.data>dataDeHojeISO()||!turma){H.erro="Escolha uma data válida e uma turma.";render();return;}
  H.carregando=true; H.carregada=false; render();
  try{
    const snap=await getDoc(doc(db,"registrosAula",`${turma.id}_${H.data}`)), dados=snap.exists()?snap.data():{};
    H.presencas={}; (turma.alunos||[]).forEach(nome=>H.presencas[nome]=dados.presencas?.[nome]||"presente");
    H.professorIdExistente=snap.exists()?(dados.professorId||""):"";   // chamada que já existe mantém o professor dela (regra do Firestore)
    H.observacoesAlunos=dados.observacoesAlunos||{}; H.conteudoId=dados.conteudoId||"";
    H.conteudo=dados.conteudoTexto||""; H.observacao=dados.observacao||""; H.carregada=true;
    H.mensagem=snap.exists()?"Já havia uma chamada nesta data. Revise os dados antes de salvar.":"Chamada não registrada. Preencha o conteúdo e a presença para criar o histórico.";
  }catch(err){H.erro="Não foi possível carregar a chamada histórica. Verifique sua conexão e tente novamente.";}
  finally{H.carregando=false;render();}
}

async function salvarChamadaHistoricaInstituicao(){
  const H=state.histChamada, turma=(state.instTurmas||[]).find(t=>t.id===H.turmaId);
  const campoConteudo=document.getElementById("hist-chamada-conteudo"), campoObservacao=document.getElementById("hist-chamada-observacao");
  if(campoConteudo) H.conteudo=campoConteudo.value;
  if(campoObservacao) H.observacao=campoObservacao.value;
  if(!turma||!H.carregada||!H.conteudo.trim()){H.erro="Informe o conteúdo da aula antes de salvar.";render();return;}
  if(!turma.professorId){H.erro="Esta turma ainda não tem professor vinculado. Peça à secretaria para corrigir o cadastro da turma antes de registrar.";render();return;}
  H.salvando=true; H.erro=""; H.mensagem=""; render();
  // turma transferida: a chamada de antes da transferência fica no nome de quem dava aula naquele dia
  const naData=professorDaTurmaNaData(turma,H.data), profId=H.professorIdExistente||naData.professorId||turma.professorId;
  const professor=(state.gestaoProfessores||[]).find(p=>p.id===profId)||{nome:naData.professorNome||""}, presencas={...(H.presencas||{})}, agora=new Date().toISOString();
  (turma.alunos||[]).forEach(nome=>{if(!presencas[nome])presencas[nome]="presente";});
  try{
    await setDoc(doc(db,"registrosAula",`${turma.id}_${H.data}`),{turmaId:turma.id,professorId:profId||state.authUser.uid,escolaId:turma.escolaId||state.escolaSelecionadaId,disciplina:turma.disciplina||"",data:H.data,conteudoId:H.conteudoId||"",conteudoTexto:H.conteudo.trim(),observacao:H.observacao.trim(),presencas,observacoesAlunos:H.observacoesAlunos||{},turmaNome:turma.nome||"",professorNome:professor?.nome||"",registradoEm:agora,registroHistorico:true,registradoPorId:state.authUser.uid,registradoPorNome:state.perfil?.nome||"Secretaria",ajustadoPorId:state.authUser.uid,ajustadoPorNome:state.perfil?.nome||"Secretaria",ajustadoEm:agora},{merge:true});   // merge: numa chamada que já existe só muda o que foi ajustado
    await sincronizarCalendarioDaChamada(turma,presencas,H.observacoesAlunos||{},turma.disciplina,{data:H.data,professorId:profId||state.authUser.uid,professorNome:professor?.nome||""});
    H.mensagem=`Chamada histórica de ${turma.nome} salva para ${formatarDataBr(H.data)}.`; H.carregada=false;
  }catch(err){H.erro=`Não foi possível salvar a chamada histórica${err?.code?` (${err.code})`:""}. Verifique as permissões e tente novamente.`;}
  finally{H.salvando=false;render();}
}

async function carregarRelatorioDoDia(escolaId, data){
  if(!escolaId) return;
  state.relDia = { data, escolaId, registros: {}, carregando: true, erro: "" };
  render();
  try {
    const snaps = await getDocs(query(collection(db, "registrosAula"), where("escolaId", "==", escolaId), where("data", "==", data)));
    if(state.relDia.data !== data) return;   // o usuário já mudou de dia
    const registros = {};
    snaps.forEach(d => { const x = d.data(); if(x.turmaId) registros[x.turmaId] = resumoDeRegistro(x); });
    state.relDia.registros = registros;
  } catch(err){
    console.error("Erro ao carregar o relatório do dia:", err?.code, err);
    if(state.relDia.data === data) state.relDia.erro = `Não foi possível carregar as chamadas deste dia${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
  } finally {
    if(state.relDia.data === data) state.relDia.carregando = false;
    render();
  }
}

function relatorioDiaView(school){
  const data = state.relDia.data || dataDeHojeISO();
  const hoje = dataDeHojeISO();
  const turmas = state.instTurmas || [];
  const nomeProf = (id, fallback) => (state.gestaoProfessores || []).find(p => p.id === id)?.nome || fallback || "";

  const barra = `
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0 16px;">
      <button type="button" class="attendance-btn" data-action="rel-dia-mover" data-d="-1" aria-label="Dia anterior">‹ Dia anterior</button>
      <button type="button" class="attendance-btn ${data === hoje ? "active present" : ""}" data-action="rel-dia-mover" data-d="0">Hoje</button>
      <button type="button" class="attendance-btn" data-action="rel-dia-mover" data-d="1" aria-label="Próximo dia">Próximo dia ›</button>
    </div>`;
  const cab = `
    <h2 class="section-title">Relatório do dia</h2>
    <p class="section-eyebrow">${escapeHtml(school.nome)} · ${escapeHtml(relDataExtenso(data))}</p>
    ${barra}`;

  if(state.instTurmasCarregando || state.relDia.carregando || state.instTurmas === null){
    return `${cab}<div style="padding:20px;font-size:14px;color:var(--slate);">Carregando o relatório…</div>`;
  }
  if(state.instTurmasErro || state.relDia.erro){
    return `${cab}<div style="padding:20px;font-size:14px;color:var(--red);">${escapeHtml(state.instTurmasErro || state.relDia.erro)}</div>`;
  }

  const registros = state.relDia.registros || {};
  const todas = horarios.aulasDoDia(data);
  const previstas = todas.filter(o => AULA_OK.includes(o.status));
  const naoPrevistas = todas.filter(o => !AULA_OK.includes(o.status));

  // uma linha por turma (duas aulas da mesma turma no dia compartilham a chamada)
  const porTurma = new Map();
  previstas.forEach(o => {
    const faixa = `${o.inicio}${o.fim ? "–" + o.fim : ""}`;
    if(!porTurma.has(o.turma.id)) porTurma.set(o.turma.id, { ...o, horarios: [faixa] });
    else porTurma.get(o.turma.id).horarios.push(faixa);
  });
  const linhas = [...porTurma.values()].map(a => {
    const reg = registros[a.turma.id] || null;
    return { a, reg, st: statusChamadaDaAula(a, reg, data) };
  });
  const nFeitas = linhas.filter(l => l.st === "feita").length;
  const nPendentes = linhas.filter(l => l.st === "atrasada").length;

  const resumo = `
    <div class="grid-cards">
      ${estCard("Aulas previstas", linhas.length, "Já considerando remarcações")}
      ${estCard("Chamadas feitas", nFeitas, linhas.length ? `${Math.round(nFeitas / linhas.length * 100)}% das aulas` : "", "var(--green, #2f6b4f)")}
      ${estCard("Pendentes", nPendentes, nPendentes ? "Aula já terminou e não há chamada" : "Nenhuma em atraso", nPendentes ? "var(--red)" : "")}
    </div>`;

  const itens = linhas.map(({ a, reg, st }) => {
    const t = a.turma;
    const prof = nomeProf(t.professorId, reg?.professorNome);
    const detalhe = reg ? `
      <div style="margin-top:10px;font-size:13.5px;color:var(--ink);display:grid;gap:4px;">
        <div><strong>Conteúdo:</strong> ${reg.conteudoTexto ? escapeHtml(reg.conteudoTexto) : `<span style="color:var(--slate);">não informado</span>`}</div>
        <div><strong>Presença:</strong> ${reg.presentes}/${reg.total} presentes${reg.faltas ? ` · ${reg.faltas} falta${reg.faltas === 1 ? "" : "s"}` : ""}${reg.justificadas ? ` · ${reg.justificadas} justificada${reg.justificadas === 1 ? "" : "s"}` : ""}</div>
        ${reg.faltaram.length ? `<div><strong>Faltaram:</strong> ${escapeHtml(reg.faltaram.join(", "))}</div>` : ""}
        ${reg.observacao ? `<div><strong>Observação:</strong> ${escapeHtml(reg.observacao)}</div>` : ""}
        ${reg.professorNome && reg.professorNome !== prof ? `<div style="color:var(--slate);">Registrado por ${escapeHtml(reg.professorNome)}</div>` : ""}
      </div>` : "";
    return `
      <div class="card" style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
          <div>
            <div style="font-size:15.5px;font-weight:600;color:var(--ink);">${escapeHtml(t.nome)}</div>
            <div style="font-size:12.5px;color:var(--slate);margin-top:2px;">${escapeHtml([a.horarios.join(" · "), t.disciplina, prof ? "Prof. " + prof : "", a.sala ? "Sala " + a.sala : ""].filter(Boolean).join(" · "))}</div>
          </div>
          ${pillStatusChamada(st, reg)}
        </div>
        ${detalhe}
      </div>`;
  }).join("") || `<div class="turmas-empty-state"><strong>Nenhuma aula prevista para este dia.</strong><span>Confira os horários das turmas na aba Horários.</span></div>`;

  const idsPrevistos = new Set(linhas.map(l => l.a.turma.id));
  const extras = Object.values(registros).filter(r => !idsPrevistos.has(r.turmaId)).map(r => {
    const t = turmas.find(x => x.id === r.turmaId);
    return `
      <div class="card" style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div>
            <div style="font-size:15.5px;font-weight:600;color:var(--ink);">${escapeHtml(t?.nome || "Turma")}</div>
            <div style="font-size:12.5px;color:var(--slate);">${escapeHtml([t?.disciplina, r.professorNome ? "Prof. " + r.professorNome : ""].filter(Boolean).join(" · "))}</div>
          </div>
          ${pillStatusChamada("feita", r)}
        </div>
        <div style="margin-top:10px;font-size:13.5px;">
          <div><strong>Conteúdo:</strong> ${r.conteudoTexto ? escapeHtml(r.conteudoTexto) : "não informado"}</div>
          <div><strong>Presença:</strong> ${r.presentes}/${r.total} presentes</div>
        </div>
      </div>`;
  }).join("");

  const cancel = naoPrevistas.map(o => {
    const rotulo = o.status === "cancelada" ? "Cancelada" : o.status === "saiu" ? "Remarcada" : "Sem aula";
    return `<div class="row"><span style="font-size:14px;color:var(--ink);">${escapeHtml(o.inicio)} · ${escapeHtml(o.turma.nome)}</span><span class="pill" style="background:rgba(18,32,50,.06);color:var(--slate);">${rotulo}</span></div>`;
  }).join("");

  const h3 = (t) => `<h3 style="font-family:var(--font-display);font-size:17px;color:var(--ink);font-weight:500;margin:20px 0 10px;">${t}</h3>`;
  return `
    ${cab}
    ${resumo}
    ${h3("Aulas do dia")}
    ${itens}
    ${extras ? h3("Chamadas fora do horário") + extras : ""}
    ${cancel ? h3("Canceladas, remarcadas ou sem aula") + `<div class="card flush">${cancel}</div>` : ""}`;
}

/* Data de hoje no formato "AAAA-MM-DD", usada como parte do id do
   documento em `registrosAula` (um por turma por dia). */
function dataDeHojeISO(){
  const hoje = new Date();
  const ano = hoje.getFullYear();
  const mes = String(hoje.getMonth() + 1).padStart(2, "0");
  const dia = String(hoje.getDate()).padStart(2, "0");
  return `${ano}-${mes}-${dia}`;
}

/* Data de hoje por extenso, em português, pra exibir na tela (ex.:
   "segunda-feira, 15 de setembro de 2026"). Antes esses cabeçalhos
   mostravam um texto fixo digitado no documento da escola (campo
   "data"), que nunca mudava — agora é sempre o dia real do aparelho
   de quem está usando o site. */
function dataDeHojeExtenso(){
  const texto = new Date().toLocaleDateString("pt-BR", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}


/* ---------------- CONTEÚDOS: EDIÇÃO (professor e secretaria) ----------------
   O banco `conteudos` é por professor + disciplina. O professor edita o
   dele na aba "Conteúdos"; a secretaria escolhe um professor da unidade na
   aba "Conteúdos" dela. escopo: "prof" | "inst". */
function contextoConteudos(escopo){
  if(escopo === "inst"){
    return {
      banco: state.instConteudos.banco,
      professorId: state.instConteudos.profId,
      escolaId: state.escolaSelecionadaId,
      setErro: (m) => { state.instConteudos.erro = m; },
    };
  }
  return {
    banco: state.professorConteudosBanco,
    professorId: state.authUser?.uid || "",
    escolaId: null,
    setErro: (m) => { state.professorConteudosErro = m; },
  };
}

function conteudosLinhasHtml(escopo, disciplina, lista, carregando){
  const msg = (t) => `<div style="padding:20px;font-size:14px;color:var(--slate);">${t}</div>`;
  if(carregando) return msg("Carregando conteúdos…");
  if(!lista.length) return msg(`Nenhum conteúdo cadastrado ainda para ${escapeHtml(disciplina)}.`);
  const excluindoId = escopo === "inst" ? state.instConteudos.excluindoId : state.professorConteudoExcluindoId;
  const ed = state.contEdit;
  return lista.map(c => {
    if(ed.id === c.id && ed.escopo === escopo){
      return `
    <div class="row" style="gap:8px;flex-wrap:wrap;">
      <input id="cont-edit-texto" class="teacher-text-input" style="flex:1;min-width:200px;" maxlength="200" value="${escapeHtml(ed.texto)}" ${ed.salvando ? "disabled" : ""} />
      <button type="button" class="teacher-primary-btn" data-action="salvar-edicao-conteudo" ${ed.salvando ? "disabled" : ""}>${ed.salvando ? "Salvando…" : "Salvar"}</button>
      <button type="button" class="attendance-btn" data-action="cancelar-edicao-conteudo" ${ed.salvando ? "disabled" : ""}>Cancelar</button>
    </div>`;
    }
    return `
    <div class="row">
      <div style="font-size:14.5px;color:var(--ink);">${escapeHtml(c.texto)}</div>
      <div style="display:flex;gap:6px;flex-shrink:0;">
        <button type="button" class="icon-acao" data-action="editar-conteudo-banco" data-escopo="${escopo}" data-id="${escapeHtml(c.id)}" aria-label="Editar conteúdo" title="Editar">${ICONS.pencil}</button>
        <button type="button" class="icon-acao icon-acao-perigo" data-action="excluir-conteudo-banco" data-escopo="${escopo}" data-disciplina="${escapeHtml(disciplina)}" data-id="${escapeHtml(c.id)}" aria-label="Excluir conteúdo" title="Excluir" ${excluindoId === c.id ? "disabled" : ""}>${excluindoId === c.id ? "…" : ICONS.trash}</button>
      </div>
    </div>`;
  }).join("");
}

/* Troca o texto de um conteúdo do banco. As chamadas já registradas guardam
   uma cópia do texto (registrosAula.conteudoTexto), então a correção também
   é aplicada nelas — assim o relatório e o relatório do dia ficam iguais.
   A propagação é "melhor esforço": se as regras do Firestore não permitirem,
   o conteúdo do banco já foi corrigido e só o histórico antigo fica como estava. */
async function editarConteudoNoBanco(ctx, id, texto){
  await updateDoc(doc(db, "conteudos", id), {
    texto,
    atualizadoEm: new Date().toISOString(),
    atualizadoPorId: state.authUser?.uid || "",
  });
  Object.values(ctx.banco).forEach(lista => lista.forEach(c => { if(c.id === id) c.texto = texto; }));
  let historico = true;
  try {
    const cond = [where("professorId", "==", ctx.professorId), where("conteudoId", "==", id)];
    if(ctx.escolaId) cond.push(where("escolaId", "==", ctx.escolaId));
    const snaps = await getDocs(query(collection(db, "registrosAula"), ...cond));
    for(let i = 0; i < snaps.docs.length; i += 400){
      const lote = writeBatch(db);
      snaps.docs.slice(i, i + 400).forEach(d => lote.update(d.ref, { conteudoTexto: texto }));
      await lote.commit();
    }
  } catch(err){
    historico = false;
    console.warn("Conteúdo corrigido, mas não foi possível atualizar as chamadas antigas:", err?.code, err);
  }
  return historico;
}

/* ---------------- SECRETARIA > CONTEÚDOS ---------------- */
async function carregarConteudosInst(profId){
  const ci = state.instConteudos;
  ci.profId = profId;
  ci.carregando = true;
  ci.erro = "";
  ci.banco = {};
  render();
  try {
    const snaps = await getDocs(query(collection(db, "conteudos"), where("professorId", "==", profId)));
    if(ci.profId !== profId) return;
    const banco = {};
    snaps.docs.forEach(d => {
      const x = d.data();
      const disc = x.disciplina || "";
      (banco[disc] = banco[disc] || []).push({ id: d.id, texto: x.texto || "" });
    });
    Object.values(banco).forEach(l => l.sort((a, b) => a.texto.localeCompare(b.texto, "pt-BR")));
    ci.banco = banco;
  } catch(err){
    console.error("Erro ao carregar conteúdos do professor:", err?.code, err);
    if(ci.profId === profId) ci.erro = `Não foi possível carregar os conteúdos deste professor${err?.code ? ` (${err.code})` : ""}.`;
  } finally {
    if(ci.profId === profId) ci.carregando = false;
    render();
  }
}

async function abrirConteudosInst(){
  const escolaId = state.escolaSelecionadaId;
  if(!escolaId) return;
  state.contEdit = { escopo: "", id: null, texto: "", salvando: false };
  if((state.gestaoProfessores === null || state.gestaoEquipeEscolaId !== escolaId) && !state.gestaoEquipeCarregando){
    await carregarEquipeDaEscola(escolaId);
  }
  const profs = state.gestaoProfessores || [];
  const ci = state.instConteudos;
  if(!profs.some(p => p.id === ci.profId)) ci.profId = profs.length === 1 ? profs[0].id : "";
  if(ci.profId) await carregarConteudosInst(ci.profId);
  else render();
}

function conteudosInstituicaoView(school){
  if(state.contSubTab === "turma"){
    return contSubAbasHtml() + relContCorpoHtml(`
    <h2 class="section-title">Conteúdos por turma</h2>
    <p class="section-eyebrow">${escapeHtml(school.nome)} · Pesquise uma turma para ver o que já foi trabalhado nela, aula a aula.</p>`);
  }
  return contSubAbasHtml() + conteudosInstListaView(school);
}

function conteudosInstListaView(school){
  const ci = state.instConteudos;
  const profs = [...(state.gestaoProfessores || [])].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const cab = `
    <h2 class="section-title">Conteúdos do semestre</h2>
    <p class="section-eyebrow">${escapeHtml(school.nome)} · Escolha um professor para ver, corrigir, adicionar ou excluir os conteúdos que ele usa na chamada.</p>`;

  if(state.gestaoProfessores === null || state.gestaoEquipeCarregando){
    return `${cab}<div style="padding:20px;font-size:14px;color:var(--slate);">Carregando professores…</div>`;
  }
  if(profs.length === 0){
    return `${cab}<div class="turmas-empty-state"><strong>Nenhum professor cadastrado nesta unidade.</strong><span>Cadastre em Gestão &gt; Criar cadastro.</span></div>`;
  }

  const selProf = `
    <select id="inst-cont-prof-select" class="teacher-text-input" style="margin-bottom:12px;">
      <option value="" ${ci.profId ? "" : "selected"} disabled>Selecione o professor</option>
      ${profs.map(p => `<option value="${escapeHtml(p.id)}" ${p.id === ci.profId ? "selected" : ""}>${escapeHtml(p.nome)}</option>`).join("")}
    </select>`;

  const prof = profs.find(p => p.id === ci.profId);
  if(!prof) return `${cab}${selProf}`;

  // disciplinas do cadastro do professor + as que já têm conteúdo
  const disciplinas = [...new Set([...(prof.disciplinas || []), ...Object.keys(ci.banco).filter(Boolean)])];
  if(disciplinas.length === 0){
    return `${cab}${selProf}<p class="section-eyebrow">Este professor ainda não tem disciplina no cadastro. Vincule uma em Professores &gt; Editar para cadastrar conteúdos.</p>`;
  }
  const disciplina = disciplinas.includes(ci.disciplina) ? ci.disciplina : disciplinas[0];
  const selDisc = disciplinas.length > 1 ? `
    <select id="inst-cont-disc-select" class="teacher-text-input" style="margin-bottom:16px;">
      ${disciplinas.map(d => `<option value="${escapeHtml(d)}" ${d === disciplina ? "selected" : ""}>${escapeHtml(d)}</option>`).join("")}
    </select>` : `<p class="section-eyebrow" style="margin:2px 0 14px;">Disciplina: <strong style="color:var(--ink);">${escapeHtml(disciplina)}</strong></p>`;

  const lista = ci.banco[disciplina] || [];
  return `
    ${cab}
    ${selProf}
    ${selDisc}
    <div class="teacher-panel">
      <h3>Adicionar conteúdo</h3>
      <input id="inst-cont-novo" class="teacher-text-input" maxlength="200" placeholder="Ex.: Frações equivalentes" value="${escapeHtml(ci.novoTexto || "")}" ${ci.salvando ? "disabled" : ""} />
      <button class="teacher-primary-btn" style="margin-top:8px;" data-action="adicionar-conteudo-inst" data-disciplina="${escapeHtml(disciplina)}" ${ci.salvando ? "disabled" : ""}>${ci.salvando ? "Adicionando…" : "Adicionar à lista"}</button>
      ${ci.erro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(ci.erro)}</p>` : ""}
      <h3 style="margin-top:22px;">Conteúdos cadastrados (${lista.length})</h3>
      <div class="card flush">${conteudosLinhasHtml("inst", disciplina, lista, ci.carregando)}</div>
    </div>`;
}

/* ---------------- RELATÓRIO: CONTEÚDOS POR TURMA ----------------
   Professor e secretaria. Lê as chamadas já registradas da turma
   (`registrosAula` por turmaId) e agrupa pelo conteúdo trabalhado; se o
   professor tem o banco da disciplina, mostra também o que ainda não foi
   visto. Só igualdades na consulta — não precisa de índice composto. */
function relFmtData(iso){
  const [a, m, d] = String(iso || "").split("-");
  return (a && m && d) ? `${d}/${m}/${a.slice(2)}` : (iso || "");
}

function abrirRelatorioConteudos(){
  state.relCont = { turmaId: "", registros: [], carregando: false, erro: "", busca: "", trocando: false, diaAberto: null, edit: null };
  const souProf = state.screen === "professor";
  if(souProf){
    const turmas = state.data.professorTurmas || [];
    if(turmas.length === 1) carregarRelatorioConteudos(turmas[0]);
  } else {
    garantirTurmasDaUnidade();
  }
}

async function carregarRelatorioConteudos(turma){
  const rc = state.relCont;
  const souProf = state.screen === "professor";
  rc.turmaId = turma.id;
  rc.registros = [];
  rc.diaAberto = null;
  rc.edit = null;
  rc.erro = "";
  rc.carregando = true;
  render();
  try {
    const cond = [where("turmaId", "==", turma.id)];
    cond.push(souProf ? where("professorId", "==", state.authUser.uid) : where("escolaId", "==", state.escolaSelecionadaId));
    const snaps = await getDocs(query(collection(db, "registrosAula"), ...cond));
    if(rc.turmaId !== turma.id) return;
    rc.registros = snaps.docs.map(d => {
      const x = d.data();
      return { data: x.data || "", conteudoId: x.conteudoId || "", conteudoTexto: x.conteudoTexto || "", professorNome: x.professorNome || "", professorId: x.professorId || "", observacao: x.observacao || "", presencas: x.presencas || {}, observacoesAlunos: x.observacoesAlunos || {} };
    }).sort((a, b) => a.data.localeCompare(b.data));
  } catch(err){
    console.error("Erro ao carregar o relatório de conteúdos:", err?.code, err);
    if(rc.turmaId === turma.id) rc.erro = `Não foi possível carregar as aulas desta turma${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
  } finally {
    if(rc.turmaId === turma.id) rc.carregando = false;
    render();
  }
}

/* Turmas disponíveis pro relatório (professor: as dele; secretaria: as da unidade). */
function relContTurmas(){
  const souProf = state.screen === "professor";
  return [...(souProf ? (state.data.professorTurmas || []) : (state.instTurmas || []))]
    .sort((a, b) => (a.nome || "").localeCompare(b.nome || "", "pt-BR"));
}

/* Lista de turmas que casam com a pesquisa (nome, disciplina, professor, sala).
   Também é chamada direto pelo handler de digitação, pra não perder o foco do campo. */
function relContResultadosHtml(){
  const souProf = state.screen === "professor";
  const nomeProf = (id) => (state.gestaoProfessores || []).find(p => p.id === id)?.nome || "";
  const termos = normalizarBusca(state.relCont.busca).split(/\s+/).filter(Boolean);
  const todas = relContTurmas();
  const achadas = todas.filter(t => {
    const alvo = normalizarBusca([t.nome, t.disciplina, t.sala, t.horario, souProf ? "" : nomeProf(t.professorId)].join(" "));
    return termos.every(tk => alvo.includes(tk));
  });
  if(achadas.length === 0) return `<div style="padding:14px 4px;font-size:14px;color:var(--slate);">Nenhuma turma encontrada para essa pesquisa.</div>`;
  const LIMITE = 30;
  const cards = achadas.slice(0, LIMITE).map(t => `
    <button type="button" class="teacher-class-card ${t.id === state.relCont.turmaId ? "active" : ""}" data-action="rel-cont-escolher-turma" data-id="${escapeHtml(t.id)}">
      <strong>${escapeHtml(t.nome || "Turma")}</strong>
      <small>${escapeHtml([t.disciplina, !souProf ? nomeProf(t.professorId) : "", t.horario].filter(Boolean).join(" · "))}</small>
    </button>`).join("");
  const mais = achadas.length > LIMITE ? `<p class="section-eyebrow" style="margin:8px 0 0;">Mostrando ${LIMITE} de ${achadas.length} turmas — digite mais para filtrar.</p>` : "";
  return `<div class="teacher-class-list">${cards}</div>${mais}`;
}

function relatorioConteudosView(){
  return relContCorpoHtml(`
    <h2 class="section-title">Conteúdos por turma</h2>
    <p class="section-eyebrow">O que já foi trabalhado em cada turma, aula a aula, com base nas chamadas registradas.</p>`);
}

/* Barra de sub-abas da aba "Conteúdos" (professor e secretaria). */
function contSubAbasHtml(){
  const b = (k, t) => `<button type="button" class="attendance-btn ${state.contSubTab === k ? "active present" : ""}" data-action="set-cont-subtab" data-key="${k}">${t}</button>`;
  return `<div style="display:flex;gap:8px;flex-wrap:wrap;margin:0 0 16px;">${b("lista", "Lista do semestre")}${b("turma", "Ver por turma")}</div>`;
}

/* Edição de uma aula de um dia que já passou — SÓ secretaria. */
function relContEdicaoHtml(turma, r){
  const ed = state.relCont.edit;
  const nomes = Object.keys(ed.presencas).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const btn = (nome, st, rot, cls) => `<button type="button" class="attendance-btn ${ed.presencas[nome] === st ? "active " + cls : ""}" data-action="rel-edit-status" data-nome="${escapeHtml(nome)}" data-st="${st}" ${ed.salvando ? "disabled" : ""}>${rot}</button>`;
  const linhas = nomes.map(n => `
      <div style="padding:8px 0;border-top:1px solid rgba(18,32,50,.08);">
        <div style="font-size:14px;font-weight:600;color:var(--ink);">${escapeHtml(n)}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0;">${btn(n, "presente", "Presente", "present")}${btn(n, "falta", "Falta", "absent")}${btn(n, "justificada", "Justificada", "justified")}</div>
        <input class="teacher-text-input" data-rel-edit-obsaluno="${escapeHtml(n)}" maxlength="300" placeholder="Observação sobre o aluno (opcional)" value="${escapeHtml(ed.obsAlunos[n] || "")}" ${ed.salvando ? "disabled" : ""} />
      </div>`).join("");
  return `
  <div class="aluno-modal-backdrop" data-action="noop">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Editar aula" data-action="noop">
      <div class="aluno-modal-head">
        <div>
          <h2>Editar aula</h2>
          <p class="section-eyebrow" style="margin:2px 0 0;">${escapeHtml(turma.nome || "Turma")} · ${escapeHtml(relDataExtenso(ed.data))}${r.professorNome ? " · Prof. " + escapeHtml(r.professorNome) : ""}</p>
        </div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="rel-edit-cancelar" aria-label="Cancelar edição" ${ed.salvando ? "disabled" : ""}>${ICONS.close}</button>
      </div>
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Conteúdo</h3>
        <input id="rel-edit-conteudo" class="teacher-text-input" list="rel-edit-conteudo-lista" maxlength="200" placeholder="Digite ou escolha da lista do professor" value="${escapeHtml(ed.conteudoTexto)}" ${ed.salvando ? "disabled" : ""} />
        <datalist id="rel-edit-conteudo-lista">${(ed.banco || []).map(c => `<option value="${escapeHtml(c.texto)}"></option>`).join("")}</datalist>
      </div>
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Observação da aula</h3>
        <textarea id="rel-edit-obs" class="teacher-text-input" rows="2" maxlength="600" ${ed.salvando ? "disabled" : ""}>${escapeHtml(ed.observacao)}</textarea>
      </div>
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Chamada</h3>
        ${linhas || `<p class="section-eyebrow">Esta aula não tem alunos na chamada.</p>`}
      </div>
      <div class="aluno-modal-section">
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="teacher-primary-btn" style="margin-top:0;" data-action="rel-edit-salvar" ${ed.salvando ? "disabled" : ""}>${ed.salvando ? "Salvando…" : "Salvar correção"}</button>
          <button type="button" class="attendance-btn" data-action="rel-edit-cancelar" ${ed.salvando ? "disabled" : ""}>Cancelar</button>
        </div>
        ${ed.erro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(ed.erro)}</p>` : ""}
      </div>
    </div>
  </div>`;
}

/* Detalhe de uma aula (turma + dia) aberto a partir do relatório de conteúdos. Só leitura (a secretaria tem o botão de editar). */
function relContDiaModalHtml(turma){
  const iso = state.relCont.diaAberto;
  if(!iso) return "";
  const r = state.relCont.registros.find(x => x.data === iso);
  if(!r) return "";
  if(state.relCont.edit && state.relCont.edit.data === iso) return relContEdicaoHtml(turma, r);
  const souInst = state.screen === "instituicao";
  const nomes = (st) => Object.keys(r.presencas).filter(n => r.presencas[n] === st).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const presentes = nomes("presente"), faltas = nomes("falta"), justificadas = nomes("justificada");
  const bloco = (titulo, lista, cor) => lista.length ? `
      <div class="aluno-modal-section">
        <h3 class="teacher-label" style="color:${cor || "var(--ink)"};">${titulo} (${lista.length})</h3>
        <div style="font-size:14px;color:var(--ink);line-height:1.5;">${escapeHtml(lista.join(", "))}</div>
      </div>` : "";
  const obsAlunos = Object.keys(r.observacoesAlunos).filter(n => (r.observacoesAlunos[n] || "").trim())
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
  return `
  <div class="aluno-modal-backdrop" data-action="rel-cont-fechar-dia">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Aula de ${escapeHtml(relFmtData(iso))}" data-action="noop">
      <div class="aluno-modal-head">
        <div>
          <h2>${escapeHtml(turma.nome || "Turma")}</h2>
          <p class="section-eyebrow" style="margin:2px 0 0;">${escapeHtml(relDataExtenso(iso))}${turma.disciplina ? " · " + escapeHtml(turma.disciplina) : ""}${r.professorNome ? " · Prof. " + escapeHtml(r.professorNome) : ""}</p>
        </div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="rel-cont-fechar-dia" aria-label="Fechar">${ICONS.close}</button>
      </div>
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Conteúdo</h3>
        <div style="font-size:14.5px;color:var(--ink);">${r.conteudoTexto ? escapeHtml(r.conteudoTexto) : `<span style="color:var(--slate);">não informado</span>`}</div>
      </div>
      ${r.observacao ? `<div class="aluno-modal-section"><h3 class="teacher-label">Observação da aula</h3><div style="font-size:14px;color:var(--ink);">${escapeHtml(r.observacao)}</div></div>` : ""}
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Presença</h3>
        <div style="font-size:14px;color:var(--ink);">${presentes.length}/${Object.keys(r.presencas).length} presentes${faltas.length ? ` · ${faltas.length} falta${faltas.length === 1 ? "" : "s"}` : ""}${justificadas.length ? ` · ${justificadas.length} justificada${justificadas.length === 1 ? "" : "s"}` : ""}</div>
      </div>
      ${bloco("Faltaram", faltas, "var(--red)")}
      ${bloco("Falta justificada", justificadas)}
      ${bloco("Presentes", presentes)}
      ${obsAlunos.length ? `<div class="aluno-modal-section"><h3 class="teacher-label">Observações sobre alunos</h3>${obsAlunos.map(n => `<div style="font-size:13.5px;color:var(--ink);margin-bottom:4px;"><strong>${escapeHtml(n)}:</strong> ${escapeHtml(r.observacoesAlunos[n])}</div>`).join("")}</div>` : ""}
      <div class="aluno-modal-section">
        ${souInst
          ? `<button type="button" class="teacher-primary-btn" style="margin-top:0;" data-action="rel-cont-editar-dia" data-data="${escapeHtml(iso)}">${ICONS.pencil} Editar esta aula</button>`
          : `<p class="section-eyebrow" style="margin:0;">Para corrigir a chamada ou o conteúdo de um dia que já passou, peça à secretaria em <strong>Suporte &gt; Ajuste de aula</strong>.</p>`}
      </div>
    </div>
  </div>`;
}

function relContCorpoHtml(cab){
  const souProf = state.screen === "professor";
  const rc = state.relCont;

  if(!souProf && (state.instTurmas === null || state.instTurmasCarregando)){
    return `${cab}<div style="padding:20px;font-size:14px;color:var(--slate);">Carregando turmas…</div>`;
  }
  const turmas = relContTurmas();
  if(turmas.length === 0){
    return `${cab}<div class="teacher-empty-state"><strong>Nenhuma turma encontrada.</strong><span>${souProf ? "Fale com a secretaria para vincular suas turmas." : "Cadastre turmas na aba Turmas."}</span></div>`;
  }

  const turma = turmas.find(t => t.id === rc.turmaId);
  const nomeProf = (id) => (state.gestaoProfessores || []).find(p => p.id === id)?.nome || "";

  // turma escolhida: mostra só uma faixa com "Trocar turma"; senão, o campo de pesquisa
  let seletor;
  if(turma && !rc.trocando){
    seletor = `
    <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin:6px 0 16px;">
      <div>
        <div style="font-size:15.5px;font-weight:600;color:var(--ink);">${escapeHtml(turma.nome || "Turma")}</div>
        <div style="font-size:12.5px;color:var(--slate);margin-top:2px;">${escapeHtml([turma.disciplina, !souProf ? nomeProf(turma.professorId) : "", turma.horario].filter(Boolean).join(" · "))}</div>
      </div>
      ${turmas.length > 1 ? `<button type="button" class="attendance-btn" data-action="rel-cont-trocar">Trocar turma</button>` : ""}
    </div>`;
  } else {
    seletor = `
    <input id="rel-cont-busca" class="teacher-text-input" type="search" autocomplete="off" placeholder="Pesquisar turma, disciplina${souProf ? "" : " ou professor"}…" value="${escapeHtml(rc.busca || "")}" style="margin:6px 0 12px;" />
    <div id="rel-cont-resultados" style="margin-bottom:16px;">${relContResultadosHtml()}</div>`;
  }

  if(!turma) return `${cab}${seletor}`;
  if(rc.trocando) return `${cab}${seletor}`;
  if(rc.carregando) return `${cab}${seletor}<div style="padding:20px;font-size:14px;color:var(--slate);">Carregando aulas…</div>`;
  if(rc.erro) return `${cab}${seletor}<div style="padding:20px;font-size:14px;color:var(--red);">${escapeHtml(rc.erro)}</div>`;

  const regs = rc.registros;
  const comConteudo = regs.filter(r => r.conteudoTexto);
  const semConteudo = regs.filter(r => !r.conteudoTexto);

  // agrupa por conteúdo, na ordem em que apareceu pela primeira vez
  const grupos = new Map();
  comConteudo.forEach(r => {
    const chave = r.conteudoId || `t:${r.conteudoTexto}`;
    if(!grupos.has(chave)) grupos.set(chave, { texto: r.conteudoTexto, datas: [] });
    grupos.get(chave).datas.push(r.data);
  });
  const vistos = [...grupos.values()];

  const resumo = `
    <div class="grid-cards">
      ${estCard("Aulas registradas", regs.length, regs.length ? `${relFmtData(regs[0].data)} a ${relFmtData(regs[regs.length - 1].data)}` : "Nenhuma chamada ainda")}
      ${estCard("Conteúdos trabalhados", vistos.length, semConteudo.length ? `${semConteudo.length} aula${semConteudo.length === 1 ? "" : "s"} sem conteúdo informado` : "Todas as aulas com conteúdo")}
    </div>`;

  const h3 = (t) => `<h3 style="font-family:var(--font-display);font-size:17px;color:var(--ink);font-weight:500;margin:20px 0 10px;">${t}</h3>`;
  const chipData = (iso) => `<button type="button" class="attendance-btn" style="padding:3px 10px;font-size:12.5px;" data-action="rel-cont-abrir-dia" data-data="${escapeHtml(iso)}" title="Abrir a aula deste dia">${escapeHtml(relFmtData(iso))}</button>`;
  const linhasVistos = vistos.map(g => `
    <div class="row" style="align-items:flex-start;">
      <div>
        ${g.datas.length === 1
          ? `<button type="button" data-action="rel-cont-abrir-dia" data-data="${escapeHtml(g.datas[0])}" style="all:unset;cursor:pointer;font-size:14.5px;color:var(--ink);text-decoration:underline dotted;text-underline-offset:3px;">${escapeHtml(g.texto)}</button>`
          : `<div style="font-size:14.5px;color:var(--ink);">${escapeHtml(g.texto)}</div>`}
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">${g.datas.map(chipData).join("")}</div>
      </div>
      <span class="pill pill-green" style="flex-shrink:0;">${g.datas.length} aula${g.datas.length === 1 ? "" : "s"}</span>
    </div>`).join("");

  return `
    ${cab}
    ${seletor}
    ${resumo}
    ${h3("Conteúdos já trabalhados")}
    <div class="card flush">${linhasVistos || `<div style="padding:20px;font-size:14px;color:var(--slate);">Nenhum conteúdo registrado nesta turma ainda.</div>`}</div>
    ${semConteudo.length ? `${h3("Aulas sem conteúdo informado")}
    <div class="card"><div style="display:flex;gap:6px;flex-wrap:wrap;">${semConteudo.map(r => chipData(r.data)).join("")}</div></div>` : ""}
    ${relContDiaModalHtml(turma)}`;
}

/* Carrega, na coleção `conteudos`, todos os conteúdos já cadastrados pelo
   professor logado, agrupados por disciplina — usado no select da chamada
   e na aba "Conteúdos". */
async function carregarConteudosDoProfessor(professorId){
  state.professorConteudosCarregando = true;
  state.professorConteudosErro = "";
  render();
  try {
    const q = query(collection(db, "conteudos"), where("professorId", "==", professorId));
    const snaps = await getDocs(q);
    const banco = {};
    snaps.docs.forEach(d => {
      const dados = d.data();
      const disciplina = dados.disciplina || "";
      if(!banco[disciplina]) banco[disciplina] = [];
      banco[disciplina].push({ id: d.id, texto: dados.texto || "" });
    });
    state.professorConteudosBanco = banco;
  } catch(err){
    state.professorConteudosErro = "Não foi possível carregar os conteúdos cadastrados. Tente recarregar a página.";
  } finally {
    state.professorConteudosCarregando = false;
    render();
  }
}

/* Cria um conteúdo novo na coleção `conteudos` (banco do semestre da
   disciplina) e já reflete no estado local. Usado tanto pela aba
   "Conteúdos" quanto pelo cadastro rápido direto na chamada. */
async function criarConteudoNoBanco(disciplina, texto){
  const novoRef = doc(collection(db, "conteudos"));
  await setDoc(novoRef, {
    professorId: state.authUser.uid,
    disciplina,
    texto,
  });
  if(!state.professorConteudosBanco[disciplina]) state.professorConteudosBanco[disciplina] = [];
  state.professorConteudosBanco[disciplina].push({ id: novoRef.id, texto });
  return novoRef.id;
}

/* Busca em `registrosAula` a chamada de hoje para a turma escolhida —
   se já existir, preenche presença/observações/conteúdo do dia; se não
   existir ainda, deixa tudo em branco pra uma chamada nova. */
async function carregarRegistroDoDia(turma){
  state.professorRegistroCarregando = true;
  state.professorRegistroErro = "";
  render();
  const data = state.professorChamadaData || dataDeHojeISO();
  try {
    const snap = await getDoc(doc(db, "registrosAula", `${turma.id}_${data}`));

    state.professorPresencas = {};
    state.professorObservacoes = {};
    turma.alunos.forEach(aluno => { state.professorObservacoes[`${turma.id}-${aluno}`] = ""; });
    state.professorConteudoSelecionadoId = "";
    state.professorConteudoObservacao = "";
    state.professorConteudoCadastrando = false;
    state.professorConteudoNovoTexto = "";
    state.professorConteudoBusca = "";
    state.professorConteudoTrocando = false;
    state.professorRegistroSalvo = false;

    if(snap.exists()){
      const dados = snap.data();
      const presencas = dados.presencas || {};
      const observacoesAlunos = dados.observacoesAlunos || {};
      Object.keys(presencas).forEach(aluno => { state.professorPresencas[`${turma.id}-${aluno}`] = presencas[aluno]; });
      Object.keys(observacoesAlunos).forEach(aluno => { state.professorObservacoes[`${turma.id}-${aluno}`] = observacoesAlunos[aluno]; });
      state.professorConteudoSelecionadoId = dados.conteudoId || "";
      state.professorConteudoObservacao = dados.observacao || "";
      state.professorRegistroSalvo = true;
    }
  } catch(err){
    state.professorRegistroErro = "Não foi possível carregar a chamada de hoje para esta turma. Tente selecioná-la de novo.";
  } finally {
    state.professorRegistroCarregando = false;
    render();
  }
}


/* Busca em "atividades" TODAS as atividades já lançadas pra essa turma
   (as duas etapas juntas) — filtramos o bimestre no cliente pra não
   depender de índice composto no Firestore, do mesmo jeito que outras
   consultas do app preferem trazer um pouco mais de dado a exigir um
   índice extra (ver comentário de carregarEquipeDaEscola). */
async function carregarAtividadesDaTurma(turma){
  state.professorAtividadesCarregando = true;
  state.professorAtividadesErro = "";
  render();
  try {
    const snap = await getDocs(query(collection(db, "atividades"), where("turmaId", "==", turma.id)));
    state.professorAtividadesTodas = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch(err){
    state.professorAtividadesTodas = [];
    state.professorAtividadesErro = "Não foi possível carregar as notas já lançadas para esta turma. Tente selecioná-la de novo.";
  } finally {
    state.professorAtividadesCarregando = false;
    render();
  }
}

/* Salva (ou corrige, se atividadeIdExistente vier preenchido) uma
   atividade e as notas da turma toda pra ela. Grava o documento
   "mestre" em "atividades" e, junto, uma cópia por aluno em
   "notasAluno" — é essa cópia que o boletim (aluno/responsável) lê,
   igual o padrão já usado pra presença (ver sincronizarCalendarioDaChamada).
   Quem ficou sem nota (campo em branco) não entra no documento mestre e
   tem a cópia em "notasAluno" apagada, caso já existisse de uma edição
   anterior. */
async function salvarAtividade(turma, bimestre, nome, notasPorAluno, atividadeIdExistente){
  const atividadeId = atividadeIdExistente || doc(collection(db, "atividades")).id;
  const agora = new Date().toISOString();
  const dataAtividade = dataDeHojeISO();

  await setDoc(doc(db, "atividades", atividadeId), {
    turmaId: turma.id,
    turmaNome: turma.nome || "",
    professorId: state.authUser.uid,
    professorNome: state.data.professorNome || "",
    escolaId: turma.escolaId,
    disciplina: turma.disciplina,
    bimestre,
    nome,
    data: dataAtividade,
    notas: notasPorAluno,
    atualizadoEm: agora,
  });

  const nomes = turma.alunos || [];
  for(let i = 0; i < nomes.length; i += 400){   // um lote do Firestore aceita até 500 gravações
    const lote = writeBatch(db);
    nomes.slice(i, i + 400).forEach((aluno, j) => {
      const ref = doc(db, "notasAluno", `${atividadeId}_${slugNome(aluno, `aluno${i + j}`)}`);
      const nota = notasPorAluno[aluno];
      if(nota === undefined){
        lote.delete(ref);   // sem nota pra esse aluno (ou foi apagada numa correção) — some do boletim dele
        return;
      }
      lote.set(ref, {
        alunoKey: chaveAluno(turma.escolaId, aluno),
        alunoNome: aluno,
        escolaId: turma.escolaId,
        turmaId: turma.id,
        turmaNome: turma.nome || "",
        disciplina: turma.disciplina,
        bimestre,
        atividadeId,
        atividadeNome: nome,
        nota,
        professorId: state.authUser.uid,
        professorNome: state.data.professorNome || "",
        atualizadoEm: agora,
      });
    });
    await lote.commit();
  }

  return { id: atividadeId, turmaId: turma.id, bimestre, nome, data: dataAtividade, notas: notasPorAluno, atualizadoEm: agora };
}

/* Apaga uma atividade e a cópia de cada aluno em "notasAluno". */
async function excluirAtividade(turma, atividadeId){
  await deleteDoc(doc(db, "atividades", atividadeId));
  const nomes = turma.alunos || [];
  for(let i = 0; i < nomes.length; i += 400){
    const lote = writeBatch(db);
    nomes.slice(i, i + 400).forEach((aluno, j) => {
      lote.delete(doc(db, "notasAluno", `${atividadeId}_${slugNome(aluno, `aluno${i + j}`)}`));
    });
    await lote.commit();
  }
}

/* Painel "Médias da turma", na aba do professor: para cada aluno, a
   média de cada bimestre e a média final (as duas etapas juntas),
   calculadas em cima de todas as atividades já lançadas na turma. */
function professorResumoMediasHtml(turma, atividades){
  if(!atividades.length) return "";
  const bim1 = atividades.filter(a => Number(a.bimestre) === 1);
  const bim2 = atividades.filter(a => Number(a.bimestre) === 2);
  const fmt = v => v === null ? "—" : v.toFixed(1);
  const cor = v => v === null ? "var(--slate)" : (v >= 7 ? "var(--green)" : "var(--red)");
  const linhas = (turma.alunos || []).map(aluno => {
    const m1 = mediaDeNotas(bim1.map(a => a.notas ? a.notas[aluno] : undefined));
    const m2 = mediaDeNotas(bim2.map(a => a.notas ? a.notas[aluno] : undefined));
    const final = (m1 !== null && m2 !== null) ? (m1 + m2) / 2 : null;
    return `
      <div class="row">
        <span style="font-size:14px;color:var(--ink);font-weight:500;">${escapeHtml(aluno)}</span>
        <span style="display:flex;gap:16px;font-size:13px;">
          <span style="color:${cor(m1)};">1º: <strong>${fmt(m1)}</strong></span>
          <span style="color:${cor(m2)};">2º: <strong>${fmt(m2)}</strong></span>
          <span style="color:${cor(final)};">Final: <strong>${fmt(final)}</strong></span>
        </span>
      </div>`;
  }).join("");
  return `
    <h3 style="margin-top:28px;">Médias da turma</h3>
    <p class="section-eyebrow">Calculadas em cima de todas as atividades já lançadas nas duas etapas.</p>
    <div class="card flush">${linhas}</div>`;
}

/* ==================================================================
   Contratos guardados no sistema (PDF salvo)
   ------------------------------------------------------------------
   Cada contrato em PDF vira um documento em `contratos/{id}` (só os
   dados: aluno, unidade, nome do arquivo, situação, datas) e o PDF em
   si fica em `contratosArquivos/{id}_{n}`, cortado em pedaços de ~700 KB
   (base64) porque o Firestore recusa documento acima de 1 MiB e o app
   não usa Storage. Um aluno pode ter vários contratos (ex.: renovação,
   segundo curso), cada um com a sua situação:
     contratos/{id}
       alunoId, escolaId, nome (arquivo), tamanho, partes,
       status: "pendente" | "assinado", criadoEm, assinadoEm, enviadoEm,
       prazoAssinatura (definido quando a secretaria envia pra assinar)
     contratosArquivos/{id}_{n}
       contratoId, alunoId, escolaId, ordem, parte (texto base64)
   O campo `contratoStatus` do aluno continua existindo (as Estatísticas
   dependem dele) e passa a ser o RESUMO dos contratos salvos: "pendente"
   se algum ainda não foi assinado, senão "assinado". `contratosSalvos`
   guarda quantos PDFs o aluno tem salvos.
   ================================================================== */
const CONTRATO_PDF_TAMANHO_MAX = 4 * 1024 * 1024;   // 4 MB por PDF
const CONTRATO_PARTE_TAMANHO = 700000;               // caracteres base64 por documento
const CONTRATO_PAGINAS_MAX = 40;                     // páginas desenhadas no visualizador
let contratoVisToken = 0;                            // cancela a abertura se o visualizador fechar antes

function normalizeContrato(id, d){
  return {
    id,
    alunoId: d.alunoId || "",
    escolaId: d.escolaId || "",
    nome: d.nome || "contrato.pdf",
    tamanho: Number(d.tamanho) || 0,
    partes: Number(d.partes) || 1,
    status: d.status === "assinado" ? "assinado" : "pendente",
    criadoEm: d.criadoEm || "",
    assinadoEm: d.assinadoEm || "",
    enviadoEm: d.enviadoEm || "",
    prazoAssinatura: d.prazoAssinatura || "",   // "AAAA-MM-DD": até quando o responsável deve assinar
  };
}

function ordenarContratos(lista){
  return lista.slice().sort((a, b) =>
    String(b.criadoEm).localeCompare(String(a.criadoEm)) || a.nome.localeCompare(b.nome));
}

function tamanhoLegivel(bytes){
  if(bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function contratosDoAluno(alunoId){
  return state.contratosInst.itens.filter(c => c.alunoId === alunoId);
}

function acharContratoSalvo(id){
  const naEscola = state.contratosInst.itens.find(c => c.id === id);
  if(naEscola) return naEscola;
  for(const k of Object.keys(state.contratosFam)){
    const achou = (state.contratosFam[k].itens || []).find(c => c.id === id);
    if(achou) return achou;
  }
  return null;
}

function contratosResetar(){
  contratoVisFechar();
  state.contratoGuia = null;
  state.contratosInst = { escolaId: null, itens: [], carregando: false, carregado: false, erro: "" };
  state.contratosFam = {};
  state.contratosGerados = { escolaId: null, itens: [], carregando: false, carregado: false, erro: "" };
  state.contratoUpStatus = "pendente";
  state.contratoUpEnviando = false;
  state.contratoUpMsg = "";
  state.contratoUpErro = "";
  state.contratoOcupado = {};
}

function textoErroContratos(err, ehEquipe){
  if(err?.code === "permission-denied"){
    return ehEquipe
      ? "O Firestore recusou a leitura dos contratos (permission-denied). Publique as regras de `contratos` e `contratosArquivos` (arquivo firestore-contratos.rules)."
      : "Não foi possível abrir os contratos agora. Fale com a secretaria.";
  }
  return `Não consegui carregar os contratos${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
}

/* ---------- carregar listas (só os dados, sem o PDF) ---------- */
async function carregarContratosDaEscola(escolaId, forcar = false){
  const c = state.contratosInst;
  if(!escolaId || c.carregando) return;
  if(!forcar && c.carregado && c.escolaId === escolaId) return;
  c.carregando = true; c.erro = "";
  render();
  try {
    const snaps = await getDocs(query(collection(db, "contratos"), where("escolaId", "==", escolaId)));
    c.itens = snaps.docs.map(d => normalizeContrato(d.id, d.data()));
    c.escolaId = escolaId;
    c.carregado = true;
  } catch(err){
    console.error("Erro ao carregar contratos:", err);
    c.itens = []; c.carregado = false;
    c.erro = textoErroContratos(err, true);
  } finally {
    c.carregando = false;
    render();
  }
}

async function carregarContratosDoAluno(alunoId, forcar = false){
  if(!alunoId) return;
  const atual = state.contratosFam[alunoId];
  if(atual && (atual.carregando || (atual.carregado && !forcar))) return;
  state.contratosFam[alunoId] = { itens: atual?.itens || [], carregando: true, carregado: false, erro: "" };
  render();
  try {
    const snaps = await getDocs(query(collection(db, "contratos"), where("alunoId", "==", alunoId)));
    state.contratosFam[alunoId] = {
      itens: snaps.docs.map(d => normalizeContrato(d.id, d.data())),
      carregando: false, carregado: true, erro: "",
    };
  } catch(err){
    console.error("Erro ao carregar contratos do aluno:", err);
    state.contratosFam[alunoId] = { itens: [], carregando: false, carregado: false, erro: textoErroContratos(err, false) };
  }
  render();
}

/* ---------- gravar / ler o PDF ---------- */
function validarArquivoContrato(arquivo){
  const ehPdf = arquivo.type === "application/pdf" || /\.pdf$/i.test(arquivo.name || "");
  if(!ehPdf) return `"${arquivo.name}" não é um PDF.`;
  if(arquivo.size > CONTRATO_PDF_TAMANHO_MAX){
    return `"${arquivo.name}" tem ${tamanhoLegivel(arquivo.size)} e o limite é ${tamanhoLegivel(CONTRATO_PDF_TAMANHO_MAX)}. Digitalize em resolução menor ou comprima o PDF.`;
  }
  return "";
}

async function salvarContratoPdf({ alunoId, escolaId, arquivo, status, enviadoEm = "" }){
  const dados = await lerArquivoComoDataUrl(arquivo);
  const partes = [];
  for(let i = 0; i < dados.length; i += CONTRATO_PARTE_TAMANHO) partes.push(dados.slice(i, i + CONTRATO_PARTE_TAMANHO));
  const ref = doc(collection(db, "contratos"));
  const hoje = dataDeHojeISO();
  const assinado = status === "assinado";
  const meta = {
    alunoId, escolaId,
    nome: arquivo.name || "contrato.pdf",
    tamanho: arquivo.size,
    partes: partes.length,
    status: assinado ? "assinado" : "pendente",
    criadoEm: hoje,
    assinadoEm: assinado ? hoje : "",
    enviadoEm: enviadoEm || "",
    criadoPor: state.authUser?.uid || "",
  };
  // tudo ou nada: ou o contrato e todos os pedaços entram, ou nada entra
  const batch = writeBatch(db);
  partes.forEach((parte, i) => {
    batch.set(doc(db, "contratosArquivos", `${ref.id}_${i}`), { contratoId: ref.id, alunoId, escolaId, ordem: i, parte });
  });
  batch.set(ref, meta);
  await batch.commit();
  const salvo = normalizeContrato(ref.id, meta);
  // cópia neste computador (navegador + pasta escolhida). Nunca derruba o salvamento.
  salvo.copiaLocal = await guardarCopiaDoArquivoLocal(arquivo, alunoId);
  return salvo;
}

/* Guarda uma cópia do PDF neste computador: sempre no navegador (IndexedDB) e, se a
   secretaria escolheu uma pasta, também lá — numa subpasta com o nome do aluno. */
async function guardarCopiaDoArquivoLocal(arquivo, alunoId){
  try {
    const aluno = (state.instAlunos || []).find(a => a.id === alunoId);
    const nomeAluno = aluno?.nome || "aluno";
    const original = String(arquivo.name || "contrato.pdf");
    const nome = /^Contrato_/.test(original) ? original : nomeArquivoContrato({
      aluno: nomeAluno, data: dataDeHojeISO(), sufixo: original.replace(/\.pdf$/i, ""),
    });
    const r = await guardarCopiaLocal({
      nome, blob: arquivo, subpasta: nomeSeguro(nomeAluno) || "aluno",
      meta: { alunoId, origem: original },
    });
    state.contratoLocal.carregado = false;   // recarrega o resumo da pasta
    return r;
  } catch(err){
    console.warn("Cópia local do contrato falhou:", err?.message || err);
    return { navegador: false, pasta: false, erro: String(err?.message || err) };
  }
}

/* HTML do contrato -> PDF (File) já com nome padrão. Usa a mesma folha da impressão. */
async function gerarPdfDoContrato(c, sufixo = ""){
  const logoUrl = new URL("imgs/logoeduca.jpeg", window.location.href).href;
  const pacote = contratoBackupPacote(c, logoUrl);
  if(!pacote) throw new Error("contrato-vazio");
  const nome = nomeArquivoContrato({
    aluno: contratoNomesAlunos(c), curso: c.curso, data: dataDeHojeISO(), sufixo,
  });
  return htmlParaPdfFile(pacote.html, nome);
}

/* Contrato recém-gerado no formulário: PDF + cópia local (em segundo plano). */
async function salvarCopiaLocalDoContratoGerado(c){
  try {
    const arquivo = await gerarPdfDoContrato(c, "");
    const r = await guardarCopiaLocal({
      nome: arquivo.name, blob: arquivo, subpasta: nomeSeguro(contratoNomesAlunos(c)) || "aluno",
      meta: { origem: "gerado" },
    });
    state.contratoLocal.carregado = false;
    return resumoCopiaLocal(r);
  } catch(err){
    console.warn("Cópia local (PDF) do contrato gerado falhou:", err?.message || err);
    return "Não consegui gerar o PDF da cópia local (o contrato em si está na aba que abriu).";
  }
}

async function lerDataUrlDoContrato(meta){
  const snaps = await Promise.all(
    Array.from({ length: meta.partes || 1 }, (_, i) => getDoc(doc(db, "contratosArquivos", `${meta.id}_${i}`)))
  );
  if(snaps.some(s => !s.exists())) throw new Error("contrato-incompleto");
  return snaps.map(s => s.data().parte).join("");
}

function dataUrlParaBlob(dataUrl){
  const [cabecalho, base64] = dataUrl.split(",");
  const mime = /data:(.*?);/.exec(cabecalho)?.[1] || "application/pdf";
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for(let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function arquivoDoContratoSalvo(meta){
  const blob = dataUrlParaBlob(await lerDataUrlDoContrato(meta));
  return new File([blob], meta.nome, { type: "application/pdf" });
}

async function baixarContratoSalvo(meta){
  const arquivo = await arquivoDoContratoSalvo(meta);
  const url = URL.createObjectURL(arquivo);
  const a = document.createElement("a");
  a.href = url; a.download = meta.nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/* ---------- resumo no cadastro do aluno ---------- */
async function sincronizarResumoContratos(alunoId, escolaId){
  const snaps = await getDocs(query(
    collection(db, "contratos"),
    where("escolaId", "==", escolaId),
    where("alunoId", "==", alunoId),
  ));
  const lista = snaps.docs.map(d => normalizeContrato(d.id, d.data()));
  const dados = { contratosSalvos: lista.length };
  if(lista.some(c => c.status === "pendente")) dados.contratoStatus = "pendente";
  else if(lista.length) dados.contratoStatus = "assinado";
  await updateDoc(doc(db, "alunos", alunoId), dados);
  const aluno = (state.instAlunos || []).find(a => a.id === alunoId);
  if(aluno) Object.assign(aluno, dados);
  const c = state.contratosInst;
  if(c.escolaId === escolaId) c.itens = c.itens.filter(x => x.alunoId !== alunoId).concat(lista);
}

/* ------------------------------------------------------------------
   Leitura de contratos em fila, em segundo plano.
   A pessoa pode escolher vários PDFs, fechar a janela e continuar usando
   o app: a leitura segue rodando e um aviso flutuante mostra a porcentagem.
   Também dá pra acrescentar mais PDFs enquanto ainda está lendo — eles
   entram no fim da fila. Com a janela fechada só o aviso é atualizado
   (sem redesenhar o app inteiro, pra não atrapalhar quem está digitando).
   ------------------------------------------------------------------ */
const filaLeituraContratos = [];

function importContratosOcupado(){
  return !!(state.importContratosLendo || state.importContratosSalvando);
}

function importContratosResetar(){
  state.importContratosModalAberto = false;
  state.importContratosItens = [];
  state.importContratosResumo = null;
  state.importContratosFimNaoVisto = false;
  state.importContratosDuplicados = 0;
  filaLeituraContratos.length = 0;
}

// avisa antes de fechar/recarregar a aba no meio de uma leitura ou importação
window.addEventListener("beforeunload", (e) => {
  if(importContratosOcupado()){ e.preventDefault(); e.returnValue = ""; }
});

/* Atualiza só o aviso flutuante. Devolve false se ele precisa ser
   (re)desenhado — aí quem chamou faz um render completo. */
function atualizarChipImportContratos(){
  const chip = document.getElementById("import-chip");
  const info = importContratosChipInfo(state);
  if(!chip || !info || chip.dataset.estado !== info.estado) return false;
  const texto = document.getElementById("import-chip-texto");
  const pct = document.getElementById("import-chip-pct");
  const fill = document.getElementById("import-chip-fill");
  if(texto) texto.textContent = info.texto;
  if(pct) pct.textContent = `${info.pct}%`;
  if(fill) fill.style.width = `${info.pct}%`;
  return true;
}

function renderImportContratos(){
  if(state.importContratosModalAberto){ render(); return; }
  if(!atualizarChipImportContratos()) renderPreservandoFoco();
}

async function enfileirarLeituraContratos(arquivos){
  // PDFs que já estão na lista (ou na fila) não entram de novo
  const repetido = (a) =>
    state.importContratosItens.some(it => it.arquivo && it.arquivo.name === a.name && it.arquivo.size === a.size)
    || filaLeituraContratos.some(f => f.name === a.name && f.size === a.size);
  const novos = [];
  arquivos.forEach(a => { if(!repetido(a) && !novos.some(n => n.name === a.name && n.size === a.size)) novos.push(a); });
  state.importContratosDuplicados = arquivos.length - novos.length;
  state.importContratosResumo = null;
  state.importContratosFimNaoVisto = false;
  if(!novos.length){ render(); return; }

  filaLeituraContratos.push(...novos);

  // já tem uma leitura andando: só soma na fila e na porcentagem
  if(state.importContratosLendo){
    state.importContratosLeitura.total += novos.length;
    renderImportContratos();
    return;
  }

  state.importContratosLendo = true;
  state.importContratosLeitura = { feito: 0, total: novos.length, pg: 0, paginas: 0 };
  render();
  try {
    while(filaLeituraContratos.length){
      const arquivo = filaLeituraContratos.shift();
      state.importContratosLeitura.pg = 0;
      state.importContratosLeitura.paginas = 0;
      try {
        const { texto, ocr } = await extrairTextoContrato(arquivo, (pg, tot) => {
          state.importContratosLeitura.pg = pg;
          state.importContratosLeitura.paginas = tot;
          state.importContratosOcrAndamento = `${arquivo.name} — lendo página ${pg} de ${tot} (escaneado)…`;
          renderImportContratos();
        });
        const { contrato, avisos } = interpretarContratoTexto(texto);
        if(ocr) avisos.unshift("Documento escaneado, lido por OCR — confira CPF, RG, datas e valores com o PDF antes de importar.");
        const precisaLogin = contratoPrecisaLoginAluno(contrato);
        if(precisaLogin) contratoSugerirAcessos(contrato, emailsUsadosDaUnidade());
        state.importContratosItens.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          arquivoNome: arquivo.name,
          arquivo,            // fica só na memória, pra poder mandar o PDF pra assinatura
          assinado: true,     // padrão: já assinado; a secretaria troca pra "pendente" se for o caso
          contrato,
          avisos,
          selecionado: true,
          // por padrão cria acesso se o curso reconhecido permitir —
          // some antes de confirmar a lista inteira, se for o caso
          criarAcesso: precisaLogin || !contrato.curso,
          status: "",
          erro: "",
        });
      } catch(err){
        console.error("Erro ao ler PDF de contrato:", arquivo.name, err);
        state.importContratosItens.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          arquivoNome: arquivo.name,
          arquivo,
          assinado: true,
          contrato: contratoEstadoInicial(),
          avisos: [err?.message === "pdfjs-nao-carregado"
            ? "A biblioteca de leitura de PDF não carregou (conexão bloqueada?). Tente de novo."
            : (err?.message === "tesseract-nao-carregado" ? "A biblioteca de leitura de escaneados (OCR) não carregou (conexão bloqueada?). Tente de novo." : "Não consegui ler este PDF. Preencha manualmente ou pule este arquivo.")],
          selecionado: false,
          criarAcesso: false,
          status: "",
          erro: "",
        });
      }
      state.importContratosLeitura.feito++;
      renderImportContratos();
    }
  } finally {
    filaLeituraContratos.length = 0;
    state.importContratosLendo = false;
    state.importContratosOcrAndamento = "";
    state.importContratosLeitura = { feito: 0, total: 0, pg: 0, paginas: 0 };
    encerrarOcrWorker();  // libera a memória do OCR
    renderImportContratos();
  }
}

async function anexarContratosDoAluno(aluno, arquivos){
  const escolaId = state.escolaSelecionadaId;
  const status = state.contratoUpStatus;
  state.contratoUpEnviando = true; state.contratoUpErro = ""; state.contratoUpMsg = "";
  render();
  let salvos = 0;
  const erros = [];
  // os PDFs são independentes entre si: envia todos ao mesmo tempo
  await Promise.all(arquivos.map(async (arq) => {
    const problema = validarArquivoContrato(arq);
    if(problema){ erros.push(problema); return; }
    try {
      await salvarContratoPdf({ alunoId: aluno.id, escolaId, arquivo: arq, status });
      salvos++;
    } catch(err){
      console.error("Erro ao salvar contrato:", arq.name, err);
      erros.push(`Não consegui salvar "${arq.name}"${err?.code ? ` (${err.code})` : ""}.`);
    }
  }));
  if(salvos){
    try { await sincronizarResumoContratos(aluno.id, escolaId); }
    catch(err){ console.warn("Contratos salvos, mas não atualizei o resumo do aluno:", err?.code || err); }
  }
  state.contratoUpMsg = salvos ? `${salvos} contrato${salvos > 1 ? "s salvos" : " salvo"} no cadastro de ${aluno.nome}.` : "";
  state.contratoUpErro = erros.join(" ");
  state.contratoUpEnviando = false;
  render();
}

async function marcarContratoSalvoAssinado(meta){
  await updateDoc(doc(db, "contratos", meta.id), { status: "assinado", assinadoEm: dataDeHojeISO() });
  await sincronizarResumoContratos(meta.alunoId, meta.escolaId);
}

async function marcarContratoSalvoEnviado(meta, prazo){
  try {
    const prazoFinal = prazo || prazoPadraoAssinatura();
    await updateDoc(doc(db, "contratos", meta.id), { enviadoEm: dataDeHojeISO(), prazoAssinatura: prazoFinal });
    meta.enviadoEm = dataDeHojeISO();
    meta.prazoAssinatura = prazoFinal;
    await marcarContratoEnviado(meta.alunoId);
  } catch(err){
    console.warn("Não consegui registrar o envio do contrato:", err?.code || err);
  }
}

async function excluirContratoSalvo(meta){
  const batch = writeBatch(db);
  for(let i = 0; i < (meta.partes || 1); i++) batch.delete(doc(db, "contratosArquivos", `${meta.id}_${i}`));
  batch.delete(doc(db, "contratos", meta.id));
  await batch.commit();
  await sincronizarResumoContratos(meta.alunoId, meta.escolaId);
}

/* ==================================================================
   Backup dos contratos GERADOS pelo sistema
   ------------------------------------------------------------------
   Toda vez que a secretaria clica em "Gerar contrato", uma cópia fica
   guardada no Firestore, sem depender de a pessoa salvar o PDF:
     contratosGerados/{id}      -> resumo + dados do formulário (sem senhas)
     contratosGeradosHtml/{id}  -> o contrato pronto (HTML, ~20 KB)
   O HTML fica em documento separado pra a lista carregar leve; ele só é
   lido quando alguém clica em "Abrir" ou "Baixar".
   ================================================================== */
function normalizeContratoGerado(id, d){
  return {
    id,
    escolaId: d.escolaId || "",
    alunos: d.alunos || "",
    responsavel: d.responsavel || "",
    curso: d.curso || "",
    cnpj: d.cnpj || "",
    geradoEm: d.geradoEm || "",
    geradoPor: d.geradoPor || "",
  };
}

async function salvarBackupContratoGerado(c){
  const escolaId = state.escolaSelecionadaId;
  if(!escolaId) throw new Error("sem-escola");
  const logoUrl = new URL("imgs/logoeduca.jpeg", window.location.href).href;
  const pacote = contratoBackupPacote(c, logoUrl);
  if(!pacote) throw new Error("contrato-vazio");
  const ref = doc(collection(db, "contratosGerados"));
  const meta = {
    escolaId,
    alunos: contratoNomesAlunos(c),
    responsavel: c.semResponsavel ? "" : (c.respNome || ""),
    curso: c.curso || "",
    cnpj: c.cnpj || "",
    geradoEm: new Date().toISOString(),
    geradoPor: state.authUser?.uid || "",
    dados: pacote.dados,
  };
  // tudo ou nada: o resumo só existe se o HTML também foi guardado
  const batch = writeBatch(db);
  batch.set(doc(db, "contratosGeradosHtml", ref.id), { escolaId, html: pacote.html });
  batch.set(ref, meta);
  await batch.commit();
  if(state.contratosGerados.carregado && state.contratosGerados.escolaId === escolaId){
    state.contratosGerados.itens = [normalizeContratoGerado(ref.id, meta), ...state.contratosGerados.itens];
  }
  return ref.id;
}

async function carregarContratosGerados(escolaId, forcar = false){
  const g = state.contratosGerados;
  if(!escolaId || g.carregando) return;
  if(!forcar && g.carregado && g.escolaId === escolaId) return;
  g.carregando = true; g.erro = "";
  render();
  try {
    const snaps = await getDocs(query(collection(db, "contratosGerados"), where("escolaId", "==", escolaId)));
    g.itens = snaps.docs.map(d => normalizeContratoGerado(d.id, d.data()))
      .sort((a, b) => String(b.geradoEm).localeCompare(String(a.geradoEm)));
    g.escolaId = escolaId;
    g.carregado = true;
  } catch(err){
    console.error("Erro ao carregar backup de contratos:", err);
    g.itens = []; g.carregado = false;
    g.erro = err?.code === "permission-denied"
      ? "O Firestore recusou a leitura do backup (permission-denied). Publique as regras de `contratosGerados` e `contratosGeradosHtml`."
      : `Não consegui carregar o backup${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
  } finally {
    g.carregando = false;
    render();
  }
}

async function lerHtmlDoBackup(id){
  const snap = await getDoc(doc(db, "contratosGeradosHtml", id));
  if(!snap.exists()) throw new Error("backup-incompleto");
  return snap.data().html || "";
}

function nomeArquivoBackup(item){
  const base = String(item.alunos || "contrato").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "contrato";
  return `contrato_${base}_${String(item.geradoEm).slice(0, 10)}.html`;
}

function backupContratosCard(){
  const g = state.contratosGerados;
  let corpo;
  if(g.carregando && !g.carregado){
    corpo = `<p class="section-eyebrow">Carregando backup…</p>`;
  } else if(g.erro){
    corpo = `<p class="teacher-error" style="color:var(--red);font-size:12.5px;">${escapeHtml(g.erro)}</p>`;
  } else if(!g.itens.length){
    corpo = `<p class="section-eyebrow">Nenhum contrato gerado ainda. A partir de agora, cada contrato gerado fica guardado aqui automaticamente.</p>`;
  } else {
    corpo = `<div class="pendente-contrato-lista">${g.itens.slice(0, 50).map(i => {
      const quando = i.geradoEm ? new Date(i.geradoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "";
      const ocupado = !!state.contratoOcupado["bk_" + i.id];
      return `
        <div class="pendente-contrato-item">
          <div class="pendente-contrato-info">
            <strong>${escapeHtml(i.alunos || "Sem nome")}</strong>
            <span>${escapeHtml([i.curso, quando && `gerado em ${quando}`].filter(Boolean).join(" · "))}</span>
          </div>
          <div class="pendente-contrato-acoes">
            <button type="button" class="aniversario-btn" data-action="contrato-backup-abrir" data-id="${escapeHtml(i.id)}" ${ocupado ? "disabled" : ""}>${ocupado ? "Abrindo…" : "Abrir / imprimir"}</button>
            <button type="button" class="aniversario-btn" data-action="contrato-backup-baixar" data-id="${escapeHtml(i.id)}" ${ocupado ? "disabled" : ""}>Baixar</button>
          </div>
        </div>`;
    }).join("")}</div>
    ${g.itens.length > 50 ? `<p class="section-eyebrow" style="margin-top:10px;">Mostrando os 50 mais recentes de ${g.itens.length}.</p>` : ""}`;
  }
  return `
    <div class="management-card management-card-wide" style="max-width:none;margin-top:16px;">
      <h3>Backup dos contratos gerados${g.carregado ? ` (${g.itens.length})` : ""}</h3>
      <p>Cada contrato gerado pelo sistema é guardado aqui automaticamente, mesmo que você esqueça de salvar o PDF. Abra para imprimir de novo ou baixe uma cópia.</p>
      ${corpo}
    </div>`;
}

/* Cartão "Cópia dos contratos neste computador" (aba Gerar e importar). */
async function carregarResumoLocal(){
  const L = state.contratoLocal;
  if(L.carregando) return;
  L.carregando = true;
  try {
    const r = await resumoLocal();
    Object.assign(L, { total: r.total, bytes: r.bytes, pasta: r.pasta, suportado: r.pastaSuportada });
  } catch { /* sem IndexedDB: o cartão só mostra o que dá */ }
  L.carregando = false; L.carregado = true;
  render();
}

function pastaLocalCard(){
  const L = state.contratoLocal;
  if(!L.carregado && !L.carregando) setTimeout(carregarResumoLocal, 0);
  const tam = L.bytes ? ` (${tamanhoLegivel(L.bytes)})` : "";
  const status = !L.carregado ? "Verificando…"
    : L.pasta ? `Pasta escolhida: <b>${escapeHtml(L.pasta)}</b>. Cada contrato é gravado em PDF numa subpasta com o nome do aluno.`
    : L.suportado ? "Nenhuma pasta escolhida ainda. Escolha uma (ex.: Documentos › Contratos Educa) para os PDFs também ficarem salvos no computador."
    : "Este navegador não permite escolher uma pasta (use o Chrome ou o Edge). As cópias ficam guardadas no navegador.";
  return `
    <div class="management-card management-card-wide" style="max-width:none;margin-top:16px;">
      <h3>Cópia dos contratos neste computador</h3>
      <p>Todo contrato gerado, importado ou renovado ganha uma cópia em PDF aqui, além do backup do sistema. ${status}</p>
      <p class="section-eyebrow" style="margin:0 0 10px;">Guardado no navegador: <b>${L.total}</b> arquivo(s)${tam}.</p>
      <div class="contrato-acoes">
        ${L.suportado ? `<button type="button" class="teacher-primary-btn" data-action="local-pasta-escolher">${L.pasta ? "Trocar pasta" : "Escolher pasta"}</button>` : ""}
        ${L.pasta ? `<button type="button" class="aniversario-btn" data-action="local-pasta-liberar">Liberar acesso à pasta</button>
          <button type="button" class="aniversario-btn" data-action="local-pasta-exportar">Copiar tudo do navegador para a pasta</button>
          <button type="button" class="aniversario-btn" data-action="local-pasta-remover">Desconectar pasta</button>` : ""}
        ${L.total ? `<button type="button" class="aniversario-btn" data-action="local-baixar-todos">Baixar tudo</button>` : ""}
      </div>
      ${L.msg ? `<p class="section-eyebrow" style="margin-top:10px;">${escapeHtml(L.msg)}</p>` : ""}
    </div>`;
}

/* Usado ao excluir o aluno: leva junto todos os contratos dele. */
async function apagarContratosDoAluno(alunoId, escolaId){
  const snaps = await getDocs(query(
    collection(db, "contratos"),
    where("escolaId", "==", escolaId),
    where("alunoId", "==", alunoId),
  ));
  for(const d of snaps.docs){
    const batch = writeBatch(db);
    for(let i = 0; i < (Number(d.data().partes) || 1); i++) batch.delete(doc(db, "contratosArquivos", `${d.id}_${i}`));
    batch.delete(d.ref);
    await batch.commit();
  }
  state.contratosInst.itens = state.contratosInst.itens.filter(c => c.alunoId !== alunoId);
}

/* ---------- visualizador dentro do app ---------- */
function contratoVisFechar(){
  contratoVisToken++;
  if(state.contratoVis?.blobUrl) URL.revokeObjectURL(state.contratoVis.blobUrl);
  state.contratoVis = null;
}

/* Abre o PDF numa janela do próprio app. As páginas são desenhadas com o
   PDF.js (que já é carregado pra importação) e guardadas como imagem, o
   que funciona igual no celular — onde um <iframe> de PDF costuma mostrar
   só a primeira página. */
async function abrirContratoNoApp(meta){
  contratoVisFechar();
  const token = contratoVisToken;
  state.contratoVis = {
    id: meta.id, nome: meta.nome, status: meta.status, assinadoEm: meta.assinadoEm,
    carregando: true, erro: "", progresso: "", paginas: [], totalPaginas: 0, blobUrl: "",
  };
  render();
  try {
    const blob = dataUrlParaBlob(await lerDataUrlDoContrato(meta));
    if(token !== contratoVisToken) return;
    state.contratoVis.blobUrl = URL.createObjectURL(blob);
    if(window.pdfjsLib){
      const pdf = await window.pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
      state.contratoVis.totalPaginas = pdf.numPages;
      const paginas = [];
      for(let p = 1; p <= Math.min(pdf.numPages, CONTRATO_PAGINAS_MAX); p++){
        if(token !== contratoVisToken) return;
        state.contratoVis.progresso = `Preparando página ${p} de ${Math.min(pdf.numPages, CONTRATO_PAGINAS_MAX)}…`;
        if(p > 1) render();
        const page = await pdf.getPage(p);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2, 1000 / base.width) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
        paginas.push(canvas.toDataURL("image/jpeg", 0.85));
      }
      if(token !== contratoVisToken) return;
      state.contratoVis.paginas = paginas;
    }
  } catch(err){
    console.error("Erro ao abrir contrato:", err);
    if(token !== contratoVisToken) return;
    state.contratoVis.erro = err?.code === "permission-denied"
      ? "Você não tem permissão para abrir este contrato."
      : "Não consegui abrir este contrato agora. Tente de novo.";
  }
  if(token !== contratoVisToken) return;
  state.contratoVis.carregando = false;
  render();
}

function contratoVisualizadorModal(){
  const v = state.contratoVis;
  if(!v) return "";
  let corpo;
  if(v.carregando){
    corpo = `<p class="contrato-vis-aviso">${escapeHtml(v.progresso || "Abrindo contrato…")}</p>`;
  } else if(v.erro){
    corpo = `<p class="contrato-vis-aviso" style="color:var(--red);">${escapeHtml(v.erro)}</p>`;
  } else if(v.paginas.length){
    corpo = v.paginas.map((src, i) => `<img class="contrato-vis-pagina" src="${src}" alt="Página ${i + 1} do contrato" />`).join("")
      + (v.totalPaginas > v.paginas.length ? `<p class="contrato-vis-aviso">Mostrando as primeiras ${v.paginas.length} de ${v.totalPaginas} páginas. Baixe o PDF para ver o resto.</p>` : "");
  } else {
    corpo = `<p class="contrato-vis-aviso">Não deu para mostrar o contrato aqui. Use “Baixar PDF” ou “Abrir em outra aba”.</p>`;
  }
  const pill = v.status === "assinado"
    ? `<span class="pill pill-green">Assinado${v.assinadoEm ? ` em ${escapeHtml(formatarDataBr(v.assinadoEm))}` : ""}</span>`
    : `<span class="pill pill-gold">Aguardando assinatura</span>`;
  const acoesArquivo = v.blobUrl ? `
        <a class="btn-secondary contrato-vis-link" href="${escapeHtml(v.blobUrl)}" download="${escapeHtml(v.nome)}">Baixar PDF</a>
        <a class="btn-secondary contrato-vis-link" href="${escapeHtml(v.blobUrl)}" target="_blank" rel="noopener">Abrir em outra aba</a>` : "";
  return `
  <div class="contrato-vis-backdrop" data-action="fechar-contrato-vis">
    <div class="contrato-vis" role="dialog" aria-modal="true" aria-label="Contrato" data-action="noop">
      <div class="contrato-vis-head">
        <div style="min-width:0;">
          <h2>${escapeHtml(v.nome)}</h2>
          ${pill}
        </div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="fechar-contrato-vis" aria-label="Fechar">${ICONS.close}</button>
      </div>
      <div class="contrato-vis-corpo">${corpo}</div>
      ${acoesArquivo ? `<div class="contrato-vis-rodape">${acoesArquivo}</div>` : ""}
    </div>
  </div>`;
}

/* ---------- telas ---------- */
/* Etiqueta do prazo de assinatura (só pra contrato pendente com prazo). */
function contratoPrazoPill(meta){
  if(meta.status !== "pendente") return "";
  const dias = diasAteISO(meta.prazoAssinatura);
  if(dias === null) return "";
  const data = escapeHtml(formatarDataBr(meta.prazoAssinatura));
  if(dias < 0) return `<span class="pill pill-red">Prazo vencido em ${data}</span>`;
  if(dias === 0) return `<span class="pill pill-red">Assine até hoje</span>`;
  if(dias <= 2) return `<span class="pill pill-red">Assine até ${data} · faltam ${dias} dia${dias > 1 ? "s" : ""}</span>`;
  return `<span class="pill pill-gold">Assine até ${data}</span>`;
}

function contratoStatusPill(meta){
  return meta.status === "assinado"
    ? `<span class="pill pill-green">Assinado${meta.assinadoEm ? ` em ${escapeHtml(formatarDataBr(meta.assinadoEm))}` : ""}</span>`
    : `<span class="pill pill-gold">Aguardando assinatura</span>`;
}

/* Uma linha de contrato salvo, com as ações da secretaria. */
function contratoItemHtml(meta, { nomeAluno = "" } = {}){
  const ocupado = !!state.contratoOcupado[meta.id];
  const pendente = meta.status === "pendente";
  const msg = state.contratoEnvioMsg[meta.id];
  const diasPrazo = pendente ? diasAteISO(meta.prazoAssinatura) : null;
  const prazoTxt = diasPrazo === null ? ""
    : diasPrazo < 0 ? ` · <b style="color:var(--red);">Prazo vencido em ${escapeHtml(formatarDataBr(meta.prazoAssinatura))}</b>`
    : ` · Prazo até ${escapeHtml(formatarDataBr(meta.prazoAssinatura))}`;
  const enviado = (meta.enviadoEm ? ` · Enviado em ${escapeHtml(formatarDataBr(meta.enviadoEm))}` : (pendente ? " · Ainda não enviado" : "")) + prazoTxt;
  return `
    <div class="pendente-contrato-item">
      <div class="pendente-contrato-info">
        <strong>${escapeHtml(nomeAluno || meta.nome)}</strong>
        <span>${nomeAluno ? `${escapeHtml(meta.nome)} · ` : ""}Salvo em ${meta.criadoEm ? escapeHtml(formatarDataBr(meta.criadoEm)) : "—"} · ${escapeHtml(tamanhoLegivel(meta.tamanho))}${enviado}</span>
        <span>${contratoStatusPill(meta)}</span>
        ${msg ? `<span class="pendente-contrato-msg">${escapeHtml(msg)}</span>` : ""}
      </div>
      <div class="pendente-contrato-acoes">
        <button type="button" class="aniversario-btn" data-action="ver-contrato" data-id="${escapeHtml(meta.id)}" ${ocupado ? "disabled" : ""}>Ver contrato</button>
        ${pendente ? `
        <button type="button" class="aniversario-btn" data-action="contrato-salvo-enviar" data-id="${escapeHtml(meta.id)}" ${ocupado ? "disabled" : ""}>${ocupado ? "Aguarde…" : (meta.enviadoEm ? "Reenviar / lembrar no WhatsApp" : "Enviar no WhatsApp")}</button>
        <button type="button" class="pendente-contrato-assinado" data-action="contrato-salvo-assinado" data-id="${escapeHtml(meta.id)}" ${ocupado ? "disabled" : ""}>Marcar como assinado</button>` : ""}
        <button type="button" class="attendance-btn" data-action="contrato-salvo-excluir" data-id="${escapeHtml(meta.id)}" aria-label="Excluir contrato" title="Excluir contrato" ${ocupado ? "disabled" : ""}>${ICONS.trash}</button>
      </div>
    </div>`;
}

/* Seção "Contratos" da ficha do aluno (secretaria). */
function contratosAlunoSection(aluno){
  const c = state.contratosInst;
  let lista;
  if(c.erro){
    lista = `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin:6px 0;">${escapeHtml(c.erro)}</p>`;
  } else if(!c.carregado){
    lista = `<p class="section-eyebrow" style="margin:6px 0;">Carregando contratos…</p>`;
  } else {
    const itens = ordenarContratos(contratosDoAluno(aluno.id));
    lista = itens.length
      ? `<div class="pendente-contrato-lista">${itens.map(m => contratoItemHtml(m)).join("")}</div>`
      : `<div class="contrato-aviso">
           <strong>Nenhum contrato salvo para este aluno.</strong>
           Anexe o PDF abaixo para ele ficar guardado no sistema — os responsáveis passam a ver na aba Contratos do app.
           ${aluno.contratoStatus ? `<br>Situação registrada antes: ${aluno.contratoStatus === "assinado" ? "assinado" : "aguardando assinatura"} (sem o PDF guardado).` : ""}
         </div>`;
  }
  return `
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Contratos</h3>
        ${lista}
        <div class="contrato-anexar-bloco">
          <label class="teacher-label" for="contrato-up-status" style="display:block;">Situação dos PDFs que vai anexar</label>
          <select id="contrato-up-status" class="teacher-text-input">
            <option value="pendente" ${state.contratoUpStatus === "pendente" ? "selected" : ""}>Aguardando assinatura</option>
            <option value="assinado" ${state.contratoUpStatus === "assinado" ? "selected" : ""}>Já assinado</option>
          </select>
          <label class="pendente-contrato-anexar" style="margin-top:10px;max-width:none;${state.contratoUpEnviando ? "opacity:.6;pointer-events:none;" : ""}">
            ${ICONS.upload} <span>${state.contratoUpEnviando ? "Salvando…" : "Anexar contrato(s) em PDF"}</span>
            <input type="file" accept="application/pdf" multiple data-contrato-anexo="${escapeHtml(aluno.id)}" style="display:none;" />
          </label>
          <p class="section-eyebrow" style="margin:6px 0 0;">Dá para escolher mais de um PDF de uma vez. Até ${escapeHtml(tamanhoLegivel(CONTRATO_PDF_TAMANHO_MAX))} cada.</p>
          ${state.contratoUpErro ? `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin-top:8px;">${escapeHtml(state.contratoUpErro)}</p>` : ""}
          ${state.contratoUpMsg ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(state.contratoUpMsg)}</p>` : ""}
        </div>
      </div>`;
}

/* Aviso no topo do app do responsável quando há contrato esperando
   assinatura (de qualquer um dos filhos). Some na própria aba Contratos. */
function contratosAvisoFamilia(){
  if(state.familiaTab === "contratos") return "";
  const pend = [];
  (state.data.familiaAlunos || []).forEach(a => {
    ((state.contratosFam[a.id] || {}).itens || []).forEach(m => { if(m.status === "pendente") pend.push({ m, a }); });
  });
  if(!pend.length) return "";
  const vencidos = pend.filter(x => diasAteISO(x.m.prazoAssinatura) !== null && diasAteISO(x.m.prazoAssinatura) < 0).length;
  const prazos = pend.map(x => x.m.prazoAssinatura).filter(Boolean).sort();
  const quando = vencidos
    ? `${vencidos === 1 ? "O prazo de 1 contrato já venceu" : `O prazo de ${vencidos} contratos já venceu`}.`
    : (prazos.length ? `Assine até ${formatarDataBr(prazos[0])}.` : "");
  return `
    <div class="contrato-aviso" style="margin-bottom:14px;${vencidos ? "border-color:var(--red);" : ""}">
      <strong>${pend.length === 1 ? "Você tem 1 contrato aguardando assinatura" : `Você tem ${pend.length} contratos aguardando assinatura`}</strong>
      ${escapeHtml(quando)} Dá para assinar pelo gov.br em poucos minutos.
      <div style="margin-top:10px;">
        <button type="button" class="teacher-primary-btn" style="margin-top:0;" data-action="${pend.length === 1 ? "contrato-guia-abrir" : "set-familia-tab"}" ${pend.length === 1 ? `data-id="${escapeHtml(pend[0].m.id)}"` : `data-key="contratos"`}>${pend.length === 1 ? "Assinar pelo gov.br" : "Ver contratos"}</button>
      </div>
    </div>`;
}

/* Passo a passo da assinatura pelo gov.br. */
function contratoGuiaModal(){
  const g = state.contratoGuia;
  if(!g) return "";
  const meta = acharContratoSalvo(g.id);
  if(!meta) return "";
  const aluno = (state.data.familiaAlunos || []).find(a => a.id === meta.alunoId);
  const nomeAluno = aluno ? aluno.nome : "";
  const zaps = SECRETARIA_WHATSAPP.map(escola => `
        <a class="btn-secondary contrato-vis-link" href="${whatsappLinkComTexto(escola.numero, MENSAGEM_CONTRATO.assinadoDevolvido(nomeAluno))}" target="_blank" rel="noopener">WhatsApp · ${escapeHtml(escola.nome)}</a>`).join("");
  return `
  <div class="contrato-vis-backdrop" data-action="contrato-guia-fechar">
    <div class="contrato-guia" role="dialog" aria-modal="true" aria-label="Assinar pelo gov.br" data-action="noop">
      <div class="contrato-vis-head">
        <div style="min-width:0;">
          <h2>Assinar pelo gov.br</h2>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">${contratoStatusPill(meta)}${contratoPrazoPill(meta)}</div>
        </div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="contrato-guia-fechar" aria-label="Fechar">${ICONS.close}</button>
      </div>
      <div class="contrato-guia-corpo">
        <p class="section-eyebrow" style="margin:0 0 12px;">Contrato${nomeAluno ? ` de ${escapeHtml(nomeAluno)}` : ""}. Leva uns 5 minutos e não tem custo.</p>
        <ol class="contrato-guia-passos">
          <li>
            <strong>Baixe o contrato</strong>
            <span>Salve o PDF no seu celular ou computador.</span>
            <button type="button" class="btn-secondary" data-action="baixar-contrato" data-id="${escapeHtml(meta.id)}">Baixar PDF</button>
          </li>
          <li>
            <strong>Entre no Assinador do gov.br</strong>
            <span>Use a sua conta gov.br. Para assinar, ela precisa ser nível <b>prata ou ouro</b> — se for bronze, aumente o nível no app gov.br (dá para fazer pelo reconhecimento facial) ou assine à mão.</span>
            <a class="teacher-primary-btn contrato-vis-link" style="margin-top:6px;text-decoration:none;" href="${escapeHtml(GOVBR_ASSINADOR_URL)}" target="_blank" rel="noopener">Abrir o Assinador gov.br</a>
          </li>
          <li>
            <strong>Envie o PDF e assine</strong>
            <span>Escolha o arquivo que você baixou, confirme os seus dados e clique em assinar.</span>
          </li>
          <li>
            <strong>Devolva o PDF assinado para a escola</strong>
            <span>Baixe o arquivo assinado e mande para a secretaria pelo WhatsApp. Assim que a escola confirmar, o contrato passa para “Assinado” aqui no app.</span>
            <div class="contrato-guia-zaps">${zaps}</div>
          </li>
        </ol>
        <p class="section-eyebrow" style="margin:14px 0 0;">Prefere no papel? Imprima, assine à mão e envie uma foto legível para a secretaria.</p>
      </div>
    </div>
  </div>`;
}

/* Aba "Contratos" do responsável: lê só o que é do filho escolhido. */
function contratosFamiliaView(student){
  const cache = state.contratosFam[student.id];
  let corpo;
  if(!cache || (cache.carregando && !cache.itens.length)){
    corpo = `<div style="padding:20px;font-size:14px;color:var(--slate);">Carregando contratos…</div>`;
  } else if(cache.erro){
    corpo = `<div style="padding:20px;font-size:14px;color:var(--red);">${escapeHtml(cache.erro)}</div>`;
  } else if(!cache.itens.length){
    corpo = `<div style="padding:20px;font-size:14px;color:var(--slate);">Nenhum contrato disponível no app ainda. Se você já assinou um contrato, a secretaria pode anexá-lo aqui.</div>`;
  } else {
    corpo = ordenarContratos(cache.itens).map(m => `
      <div class="row contrato-fam-item">
        <div style="min-width:0;">
          <div style="color:var(--ink);font-weight:600;font-size:14px;word-break:break-word;">${escapeHtml(m.nome)}</div>
          <div style="color:var(--slate);font-size:12.5px;margin-top:2px;">Anexado em ${m.criadoEm ? escapeHtml(formatarDataBr(m.criadoEm)) : "—"} · ${escapeHtml(tamanhoLegivel(m.tamanho))}</div>
          <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:6px;">${contratoStatusPill(m)}${contratoPrazoPill(m)}</div>
        </div>
        <div class="contrato-fam-acoes">
          ${m.status === "pendente" ? `<button type="button" class="teacher-primary-btn" style="margin-top:0;" data-action="contrato-guia-abrir" data-id="${escapeHtml(m.id)}">Assinar pelo gov.br</button>` : ""}
          <button type="button" class="${m.status === "pendente" ? "btn-secondary" : "teacher-primary-btn"}" style="margin-top:0;" data-action="ver-contrato" data-id="${escapeHtml(m.id)}">Ver contrato</button>
          <button type="button" class="btn-secondary" data-action="baixar-contrato" data-id="${escapeHtml(m.id)}">Baixar PDF</button>
        </div>
      </div>`).join("");
  }
  return `
    <h2 class="section-title">Contratos</h2>
    <p class="section-eyebrow">Contratos de prestação de serviços de ${escapeHtml(student.nome)}</p>
    <div class="card flush">${corpo}</div>`;
}

async function carregarResponsaveisDoAluno(alunoId){
  state.alunoRespCarregando = true;
  render();
  try {
    const q = query(
      collection(db, "responsaveis"),
      where("escolaId", "==", state.escolaSelecionadaId),
      where("alunosIds", "array-contains", alunoId),
    );
    const snaps = await getDocs(q);
    state.alunoRespVinculados = snaps.docs.map(d => ({
      id: d.id, nome: d.data().nome || "", contato: d.data().contato || "",
      email: d.data().email || "", parentesco: d.data().parentesco || "",
    }));
  } catch(err){
    state.alunoRespVinculados = [];
  } finally {
    state.alunoRespCarregando = false;
    render();
  }
}

/* Exclui o cadastro do aluno (coleção `alunos`) e tenta manter o resumo
   guardado em escolas/{id}.alunos em sincronia. Se a instituição criou o
   aluno com login (Firebase Auth), esse login não é apagado por aqui —
   a exclusão de contas de autenticação exige privilégio de admin, então
   fica registrado só o cadastro; se for preciso, revogue o acesso à parte. */
async function excluirAlunoDaInstituicao(aluno, escolaId){
  state.alunoExcluindo = true;
  state.alunoDetalheErro = "";
  render();
  try {
    // O documento de login (usuarios/{uid}) precisa sair ANTES do cadastro
    // do aluno: a regra de segurança descobre a unidade dele lendo
    // alunos/{id}, que deixa de existir depois do deleteDoc abaixo.
    const uid = aluno.uid || await descobrirUidDoAluno(aluno.id);
    let loginDocApagado = false;
    if(uid) await apagarCredencial(uid);
    if(uid){
      try {
        await deleteDoc(doc(db, "usuarios", uid));
        loginDocApagado = true;
      } catch(e){
        console.warn("Não consegui apagar o cadastro de login do aluno (usuarios):", e?.code || e);
      }
    }

    await deleteDoc(doc(db, "alunos", aluno.id));

    // A turma guarda só o NOME do aluno (turmas/{id}.alunos), então apagar
    // alunos/{id} não tira ele da lista de chamada. Aqui removemos o nome de
    // todas as turmas da unidade — lendo direto do Firestore, sem depender de
    // state.instTurmas já estar carregado. Se ainda existir outro aluno com o
    // mesmo nome na unidade (homônimo), não mexemos, pra não tirar o errado.
    try {
      const alvoNome = normalizarNome(aluno.nome);
      const homonimo = (state.instAlunos || []).some(a => a.id !== aluno.id && normalizarNome(a.nome) === alvoNome);
      if(!homonimo){
        const turmasSnap = await getDocs(query(collection(db, "turmas"), where("escolaId", "==", escolaId)));
        await Promise.all(turmasSnap.docs.map(async d => {
          const gravados = (d.data().alunos || []).filter(n => normalizarNome(n) === alvoNome);
          if(!gravados.length) return;
          await updateDoc(d.ref, { alunos: arrayRemove(...gravados) });
          const local = (state.instTurmas || []).find(t => t.id === d.id);
          if(local) local.alunos = (local.alunos || []).filter(n => normalizarNome(n) !== alvoNome);
        }));
      }
    } catch(e){
      console.warn("Não consegui tirar o aluno das turmas:", e?.code || e);
    }

    try { await apagarContratosDoAluno(aluno.id, escolaId); }
    catch(e){ console.warn("Não consegui apagar os contratos salvos do aluno:", e?.code || e); }
    try { await apagarBoletosDoAluno(aluno.id, escolaId); }
    catch(e){ console.warn("Não consegui apagar os carnês salvos do aluno:", e?.code || e); }
    try {
      await updateDoc(doc(db, "escolas", escolaId), {
        alunos: arrayRemove({ nome: aluno.nome, turma: aluno.turma }),
      });
    } catch(_syncErr) {
      // Não bloqueia a exclusão principal se só esse resumo falhar em atualizar.
    }

    // Tira o aluno da lista de quem era responsável por ele — senão o
    // responsável continua vendo um "filho" que não existe mais.
    try {
      const qResp = query(
        collection(db, "responsaveis"),
        where("escolaId", "==", escolaId),
        where("alunosIds", "array-contains", aluno.id),
      );
      const respSnap = await getDocs(qResp);
      await Promise.all(respSnap.docs.map(async d => {
        const restantes = (d.data().alunosIds || []).filter(x => x !== aluno.id);
        await updateDoc(d.ref, { alunosIds: restantes });
        if(d.data().uid){
          try { await updateDoc(doc(db, "usuarios", d.data().uid), { alunosIds: restantes }); } catch(_e){ /* ignora */ }
        }
      }));
    } catch(_vinculoErr) { /* não bloqueia a exclusão principal */ }

    // Se a Cloud Function de admin estiver publicada, apaga o login em si
    // (Firebase Authentication).
    if(uid){
      try { await excluirLoginDeOutroUsuario(uid); } catch(_e){ /* sem backend: login fica órfão */ }
    }

    state.instAlunos = (state.instAlunos || []).filter(a => a.id !== aluno.id);
    state.alunoDetalheId = null;
    state.alunoExcluirConfirmando = false;
    state.instituicaoMensagem = `Aluno "${aluno.nome}" excluído com sucesso.`;
  } catch(err){
    state.alunoDetalheErro = `Não foi possível excluir o aluno agora${err.code ? ` (${err.code})` : ""}. Tente de novo.`;
  } finally {
    state.alunoExcluindo = false;
    render();
  }
}

/* A sub-aba "Senhas & acessos" mistura alunos, professores e
   responsáveis numa lista só, então precisa das duas cargas (a lista de
   alunos e a de equipe) — que até aqui só eram feitas quando as abas
   correspondentes eram abertas. */
/* Todos os logins que já existem na unidade (alunos, responsáveis e
   professores). É o que permite gerar "joao.silva" pro primeiro João
   Silva e "joao.p.silva" pro segundo, em vez de esbarrar num e-mail
   repetido só na hora de salvar. Cobre a unidade aberta; homônimo de
   outra unidade ainda pode existir, e aí a criação do login tenta a
   próxima variação sozinha. */
function emailsUsadosDaUnidade(){
  const emails = [];
  (state.instAlunos || []).forEach(a => a.email && emails.push(a.email));
  (state.gestaoResponsaveis || []).forEach(r => r.email && emails.push(r.email));
  (state.gestaoProfessores || []).forEach(p => p.email && emails.push(p.email));
  return emails;
}

function garantirPessoasDaUnidade(){
  const escolaId = state.escolaSelecionadaId;
  if(!escolaId) return;
  if((state.instAlunos === null || state.instAlunosEscolaId !== escolaId) && !state.instAlunosCarregando){
    carregarAlunosDaInstituicao(escolaId);
  }
  if((state.gestaoProfessores === null || state.gestaoEquipeEscolaId !== escolaId) && !state.gestaoEquipeCarregando){
    carregarEquipeDaEscola(escolaId);
  }
  if(state.aniversarioMsgsEscolaId !== escolaId){
    carregarMensagensAniversario(escolaId);
  }
  // as turmas alimentam o seletor "Turma" dos contratos
  garantirTurmasDaUnidade();
}

/* Cadastros de aluno feitos ANTES de o uid passar a ser guardado no
   próprio documento do aluno não sabem qual é o login deles. Nesse caso,
   procuramos em "usuarios" quem aponta para esse alunoId. Se as regras do
   Firestore não deixarem a instituição listar "usuarios", devolve null —
   e a tela cai no plano B (pedir o e-mail pra secretaria digitar). */
async function descobrirUidDoAluno(alunoId){
  try {
    const snaps = await getDocs(query(collection(db, "usuarios"), where("alunoId", "==", alunoId)));
    const primeiro = snaps.docs[0];
    return primeiro ? primeiro.id : null;
  } catch(_err){
    return null;
  }
}

/* Tira o acesso (login) de um aluno SEM apagar o cadastro dele: apaga o
   login no Firebase Authentication (se a Cloud Function estiver
   publicada), apaga usuarios/{uid} (é o que impede o app de reconhecer
   o login) e limpa uid/e-mail do documento do aluno. O aluno continua
   na turma, com histórico, e o responsável segue acessando por ele.
   Devolve "ok" ou "sem-login" (não havia login pra tirar). */
async function removerLoginDoAluno(aluno){
  // Caminho principal: a Cloud Function faz tudo no servidor e acha o
  // login mesmo nos cadastros antigos, que não guardam o uid.
  try {
    const r = await chamarFuncaoAdmin("removerLoginAluno", { alunoId: aluno.id });
    aluno.uid = null;
    aluno.email = "";
    return r && r.removido ? "ok" : "sem-login";
  } catch(err){
    const code = err?.code || "";
    const semBackend = code === "functions/not-found" || code === "functions/unavailable" || code === "functions/internal";
    if(!semBackend) throw err;
  }

  // Plano B (função ainda não publicada): só dá pra agir quando o uid está
  // gravado no aluno. Sem uid não há como achar o login daqui, e fingir
  // que removeu deixaria a pessoa entrando — então avisa com um erro.
  if(!aluno.uid && !aluno.email) return "sem-login";
  if(!aluno.uid){
    const e = new Error("Login antigo, sem uid gravado: precisa da Cloud Function removerLoginAluno publicada.");
    e.code = "login-nao-localizado";
    throw e;
  }
  try { await excluirLoginDeOutroUsuario(aluno.uid); } catch(_e){ /* sem backend: o login fica órfão no Auth, mas sem perfil não entra */ }
  await deleteDoc(doc(db, "usuarios", aluno.uid));
  await updateDoc(doc(db, "alunos", aluno.id), { uid: deleteField(), email: "" });
  aluno.uid = null;
  aluno.email = "";
  return "ok";
}

/* Alunos da Recreação que ainda têm login (uid ou e-mail gravado). */
function alunosRecreacaoComLogin(){
  return (state.instAlunos || []).filter(a => ehTurmaDeRecreacao(a.turma) && (a.uid || a.email));
}

/* Exclui um responsável da unidade: apaga o cadastro em "responsaveis",
   o documento de login em "usuarios" (se ele tinha acesso) e, quando a
   Cloud Function de admin está publicada, o login em si. */
async function excluirResponsavelDaEscola(responsavel){
  await deleteDoc(doc(db, "responsaveis", responsavel.id));
  if(responsavel.uid){
    await apagarCredencial(responsavel.uid);
    try { await deleteDoc(doc(db, "usuarios", responsavel.uid)); } catch(_e){ /* ignora */ }
    try { await excluirLoginDeOutroUsuario(responsavel.uid); } catch(_e){ /* sem backend: login fica órfão */ }
  }
}

/* Dá acesso (e-mail/senha) a um responsável que foi cadastrado sem login
   — o caso do cadastro rápido feito pela ficha do aluno. Usa o app
   secundário pra não deslogar quem está na Gestão. */
async function criarLoginParaResponsavel(responsavel, email, senha){
  const cred = await createUserWithEmailAndPassword(secondaryAuth, email, senha);
  const uid = cred.user.uid;
  try {
    await setDoc(doc(db, "usuarios", uid), {
      role: "responsavel", nome: responsavel.nome, email,
      alunosIds: responsavel.alunosIds || [],
      escolaId: state.escolaSelecionadaId,
    });
    await updateDoc(doc(db, "responsaveis", responsavel.id), { uid, email });
    await guardarCredencial({ uid, tipo: "responsavel", nome: responsavel.nome, email, senha, escolaId: state.escolaSelecionadaId, docId: responsavel.id });
    return uid;
  } catch(err){
    try { await cred.user.delete(); } catch(_e){ /* ignora */ }
    throw err;
  } finally {
    try { await signOut(secondaryAuth); } catch(_e){ /* ignora */ }
  }
}

/* Cria o login (Firebase Auth) e os documentos no Firestore para um novo
   aluno, responsável, professor ou membro da equipe administrativa.
   Usa o app secundário do Firebase para não deslogar a instituição. */
/* Cria o cadastro de um novo aluno, responsável, professor ou membro da
   equipe administrativa.
   - responsavel: grava o registro na coleção `responsaveis` e, se vier
     e-mail e senha, cria também o login (Firebase Auth) — quando vem
     sem e-mail/senha (cadastro rápido pela ficha do aluno), fica só
     como registro, sem login, podendo ganhar acesso depois.
   - aluno / professor / instituicao: além do(s) documento(s), cria o
     login (Firebase Auth) usando o app secundário, pra não deslogar
     quem está usando a Gestão. */
/* Cria o login tentando, em ordem, cada e-mail da lista. Se o primeiro
   já estiver em uso (homônimo de outra unidade, por exemplo), passa pro
   próximo sozinho em vez de estourar o erro na cara da secretaria.
   Devolve também qual e-mail acabou valendo. */
async function criarLoginComAlternativas(emails, senha){
  const candidatos = emails.filter(Boolean);
  let ultimoErro = null;
  for(const candidato of candidatos){
    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, candidato, senha);
      return { cred, email: candidato };
    } catch(err){
      ultimoErro = err;
      // qualquer erro que não seja "e-mail ocupado" é problema de verdade
      if(err?.code !== "auth/email-already-in-use") throw err;
    }
  }
  throw ultimoErro || new Error("Nenhum e-mail disponível para criar o login.");
}

async function criarUsuarioNaInstituicao({ role, nome, email, senha, escolaId, escolasIds, turma, disciplinas, contato, alunosIds, nascimento, emailsAlternativos, sexo, parentesco }){
  if(role === "responsavel"){
    const novoResponsavelRef = doc(collection(db, "responsaveis"));
    await setDoc(novoResponsavelRef, {
      nome, escolaId, contato: contato || "",
      email: email || "",   // guardado pra Gestão poder reenviar senha depois
      parentesco: parentesco || "",   // "pai" | "mae" | "responsavel_legal" | ""
      alunosIds: alunosIds || [],
    });

    // Se vier e-mail e senha, cria também o login (Firebase Auth) do
    // responsável — igual já acontece com aluno/professor/instituição.
    // Sem e-mail/senha (ex.: cadastro rápido pela ficha do aluno), o
    // responsável fica só como registro, sem acesso, como antes.
    if(!email || !senha) return { responsavelId: novoResponsavelRef.id };

    const { cred, email: emailFinal } = await criarLoginComAlternativas(
      [email, ...(emailsAlternativos || [])], senha,
    );
    const uid = cred.user.uid;
    try {
      await setDoc(doc(db, "usuarios", uid), { role: "responsavel", nome, email: emailFinal, alunosIds: alunosIds || [], escolaId });
      // Guarda o uid também no cadastro em "responsaveis" pra podermos, mais
      // tarde (na Gestão), editar os alunos vinculados em UM lugar só e
      // refletir no login do responsável ao mesmo tempo.
      await updateDoc(novoResponsavelRef, { uid, email: emailFinal });
      await guardarCredencial({ uid, tipo: "responsavel", nome, email: emailFinal, senha, escolaId, docId: novoResponsavelRef.id });
      return { responsavelId: novoResponsavelRef.id, uid, email: emailFinal };
    } catch(err){
      // A gravação em "usuarios" falhou depois do login já ter sido criado.
      // Desfaz o login pra não deixar uma conta "fantasma" presa no e-mail.
      try { await cred.user.delete(); } catch(_deleteErr) { /* segue mesmo se não conseguir apagar */ }
      throw err;
    } finally {
      try { await signOut(secondaryAuth); } catch(_signOutErr) { /* ignora */ }
    }
  }

  if(role === "aluno"){
    // 1. grava o cadastro do aluno primeiro (é o que alimenta o dashboard dele)
    const idAluno = await proximoIdAluno();
    const novoAlunoRef = doc(collection(db, "alunos"));
    await setDoc(novoAlunoRef, {
      nome, turma: turma || "", escolaId, contato: contato || "",
      idAluno, sexo: sexo || "",
      situacao: "ativo", matriculadoEm: dataDeHojeISO(),   // alimenta as Estatísticas
      nascimento: nascimento || "",   // usado pela aba "Aniversários"
      email: email || "",   // e-mail de acesso, pra Gestão poder redefinir a senha depois
      foto: "",
      notas: [],
      presenca: { percentual: 0, faltasMes: 0, registros: [] },
      financeiro: { mensalidades: [] },
      comunicados: [],
    });
    await updateDoc(doc(db, "escolas", escolaId), {
      alunos: arrayUnion({ nome, turma: turma || "" }),
    });

    // Aluno sem e-mail/senha fica só como cadastro, sem login — é o caso
    // da Recreação, em que quem acompanha pelo app é o responsável.
    if(!email || !senha) return { alunoId: novoAlunoRef.id, idAluno };

    // 2. cria o login do aluno (Firebase Auth) no app secundário, pra não
    //    deslogar a instituição que está fazendo o cadastro.
    const { cred, email: emailFinal } = await criarLoginComAlternativas(
      [email, ...(emailsAlternativos || [])], senha,
    );
    const uid = cred.user.uid;
    try {
      await setDoc(doc(db, "usuarios", uid), { role: "aluno", nome, email: emailFinal, alunoId: novoAlunoRef.id });
      // Guarda o uid no próprio cadastro do aluno: é o que permite à
      // Gestão trocar a senha / excluir o login dele depois sem precisar
      // varrer a coleção "usuarios" atrás de quem tem esse alunoId.
      await updateDoc(novoAlunoRef, { uid, email: emailFinal });
      await guardarCredencial({ uid, tipo: "aluno", nome, email: emailFinal, senha, escolaId, docId: novoAlunoRef.id });
      return { alunoId: novoAlunoRef.id, idAluno, uid, email: emailFinal };
    } catch(err){
      // A gravação em "usuarios" falhou depois do login já ter sido criado.
      // Desfaz o login pra não deixar uma conta "fantasma" presa no e-mail
      // (o cadastro em "alunos" continua valendo e pode ganhar um login
      // depois, se for tentado de novo).
      try { await cred.user.delete(); } catch(_deleteErr) { /* segue mesmo se não conseguir apagar */ }
      throw err;
    } finally {
      try { await signOut(secondaryAuth); } catch(_signOutErr) { /* ignora */ }
    }
  }

  // professor / instituicao: precisa de login de verdade
  const cred = await createUserWithEmailAndPassword(secondaryAuth, email, senha);
  const uid = cred.user.uid;

  try {
    const usuarioDoc = { role, nome, email };
    let listaEscolas = [];
    if(role === "professor"){
      usuarioDoc.disciplinas = disciplinas || [];
      usuarioDoc.sexo = sexo || "";
      // Guarda a(s) escola(s) do professor pra podermos listá-lo na tela de
      // aba "Professores" e vincular turmas a ele — um
      // professor pode dar aula em mais de uma unidade. "escolaId" (a
      // primeira da lista) fica guardado também só por compatibilidade com
      // cadastros antigos que ainda dependem dele.
      listaEscolas = (escolasIds && escolasIds.length) ? escolasIds : [escolaId];
      usuarioDoc.escolasIds = listaEscolas;
      usuarioDoc.escolaId = listaEscolas[0];
    }
    if(role === "instituicao"){
      // Equipe pode ter acesso a mais de uma unidade (a pessoa escolhe a unidade ao entrar).
      usuarioDoc.escolasIds = (escolasIds && escolasIds.length) ? escolasIds : [escolaId];
    }

    await setDoc(doc(db, "usuarios", uid), usuarioDoc);

    if(role === "professor"){
      // Um documento de vínculo por escola, em vez de depender de uma
      // consulta "array-contains" em cima de "escolasIds" (que o Firestore
      // nega quando a regra de segurança também precisa de um get()
      // cruzado — ver DATABASE.md). Consultar "escolaProfessores" com
      // "escolaId ==" é uma igualdade simples, então a regra de segurança
      // consegue confirmar o acesso sem recusar a consulta inteira.
      // Um professor em 2 escolas gera 2 documentos aqui, um pra cada.
      await Promise.all(listaEscolas.map(id => setDoc(
        doc(db, "escolaProfessores", `${id}_${uid}`),
        { escolaId: id, professorId: uid, nome, email, disciplinas: disciplinas || [], sexo: sexo || "" },
      )));
    }

    return { uid };
  } catch(err){
    // A gravação no Firestore falhou depois do login já ter sido criado.
    // Desfaz o login pra não deixar uma conta "fantasma" (sem cadastro)
    // presa no e-mail, o que travaria uma nova tentativa.
    try { await cred.user.delete(); } catch(_deleteErr) { /* segue mesmo se não conseguir apagar */ }
    throw err;
  } finally {
    // Encerra a sessão do app secundário em qualquer cenário (sucesso ou erro).
    try { await signOut(secondaryAuth); } catch(_signOutErr) { /* ignora */ }
  }
}

/* ------------------------------------------------------------------
   Cadastros criados junto com o contrato.
   Depois de gerar o documento, a secretaria não precisa digitar tudo de
   novo na aba "Criar cadastro": o aluno entra na coleção `alunos` (com
   data de nascimento e WhatsApp, que é o que alimenta os aniversários),
   o responsável entra em `responsaveis` já vinculado a ele, e os dois
   ganham login — menos o aluno de Recreação, que por ser pequeno não
   recebe acesso próprio.
   Se o aluno já existir na unidade (mesmo nome), o cadastro é apenas
   atualizado, sem duplicar nem mexer no login que ele já tem. */
async function criarCadastrosDoContrato(c){
  const escolaId = state.escolaSelecionadaId;
  const avisos = [];
  const resultado = { aluno: null, aluno2: null, responsavel: null, avisos };
  const precisaLoginAluno = contratoPrecisaLoginAluno(c);

  // Cada aluno do contrato (um, ou dois irmãos) passa pelo mesmo caminho:
  // cadastro (ou atualização), login, turma e situação da assinatura.
  const processarAluno = async ({ nome, nascimento, contato, emailCampo, senhaCampo }) => {
    const nomeLimpo = String(nome || "").trim();
    const emailDigitado = String(c[emailCampo] || "").trim();
    // Novo curso: o aluno é achado pelo id do cadastro (não pelo nome digitado)
    const porId = (c.novoCurso && c.alunoExistenteId && emailCampo === "emailAluno")
      ? (state.instAlunos || []).find(a => a.id === c.alunoExistenteId) : null;
    const jaCadastrado = porId || (state.instAlunos || [])
      .find(a => normalizarNome(a.nome) === normalizarNome(nomeLimpo));

    // Novo curso nunca cria cadastro nem login: se não achou o aluno, para aqui.
    if(c.novoCurso && !jaCadastrado){
      const e = new Error("aluno-nao-encontrado");
      e.code = "novo-curso-sem-cadastro";
      throw e;
    }

    let alunoId = jaCadastrado?.id || null;
    let acesso = null;

    if(jaCadastrado){
      const atualiza = {
        nascimento: nascimento || jaCadastrado.nascimento || "",
        contato: contato || jaCadastrado.contato || "",
      };
      // curso novo não troca o curso/turma principal que o aluno já tem
      if(!c.novoCurso) atualiza.turma = c.curso || jaCadastrado.turma || "";
      await updateDoc(doc(db, "alunos", jaCadastrado.id), atualiza);
      avisos.push(c.novoCurso
        ? `${nomeLimpo}: curso ${c.curso} registrado no cadastro que já existia — nenhum login novo foi criado.`
        : `${nomeLimpo} já tinha cadastro nesta unidade — atualizei os dados e mantive o acesso que já existia.`);
    } else {
      const criado = await criarUsuarioNaInstituicao({
        role: "aluno",
        nome: nomeLimpo,
        turma: c.curso,
        escolaId,
        contato: contato || "",
        nascimento: nascimento || "",
        // sem e-mail/senha o aluno fica só com cadastro, sem login
        email: precisaLoginAluno ? emailDigitado : "",
        senha: precisaLoginAluno ? c[senhaCampo] : "",
        // se o login escolhido já estiver ocupado, cai pra próxima variação
        emailsAlternativos: precisaLoginAluno ? variantesDeEmail(nomeLimpo, DOMINIO_ALUNO) : [],
      });
      alunoId = criado.alunoId;
      // Decide pelo que REALMENTE aconteceu (criado.email só vem preenchido
      // se um login foi criado de verdade), não só pela regra do curso —
      // isso cobre também a importação em lote, onde a secretaria pode
      // desmarcar "criar acesso" mesmo num curso que normalmente ganharia.
      if(criado.email){
        acesso = { email: criado.email, senha: c[senhaCampo] };
        if(criado.uid) await marcarSenhaProvisoria(criado.uid);
        if(criado.email !== emailDigitado){
          avisos.push(`Já existia um login "${emailDigitado}", então ${nomeLimpo} ficou com "${criado.email}".`);
          c[emailCampo] = criado.email;
        }
      } else if(precisaLoginAluno){
        avisos.push(`${nomeLimpo} ficou sem login (nenhum e-mail foi gerado).`);
      } else {
        avisos.push(`Aluno de ${c.curso} não recebe login próprio — só o responsável acompanha pelo app.`);
      }
      // Registra na lista local (sem esperar um novo carregamento do
      // Firestore) — essencial numa importação em lote e também aqui: se
      // o segundo irmão (ou outro contrato do lote) for do mesmo
      // responsável, ele precisa achar esse aluno já criado.
      if(state.instAlunos){
        state.instAlunos.push(normalizeAluno(alunoId, {
          nome: nomeLimpo, turma: c.curso, escolaId,
          contato: contato || "", nascimento: nascimento || "",
          email: criado.email || "", uid: criado.uid || null,
        }));
      }
    }

    // --- turma ---
    if(alunoId && c.turmaId){
      const turmaEscolhida = (state.instTurmas || []).find(t => t.id === c.turmaId);
      const nomeNaTurma = jaCadastrado ? jaCadastrado.nome : nomeLimpo;
      try {
        const r = await vincularAlunoNaTurma(nomeNaTurma, c.turmaId);
        const nomeTurma = turmaEscolhida?.nome || "escolhida";
        avisos.push(r === "ja-estava"
          ? `${nomeNaTurma} já estava na turma ${nomeTurma}.`
          : `${nomeNaTurma} foi colocado(a) na turma ${nomeTurma}.`);
      } catch(err){
        console.error("Erro ao colocar o aluno na turma:", err);
        avisos.push(`Não consegui colocar ${nomeNaTurma} na turma agora${err?.code ? ` (${err.code})` : ""}. Abra a ficha do aluno e adicione a turma por lá.`);
      }
    }

    // --- vigência (alimenta a aba Renovações) ---
    if(alunoId && c.curso && c.dataTermino){
      try {
        await registrarMatricula(alunoId, {
          curso: c.curso, inicio: c.dataInicio || "", termino: c.dataTermino, meses: contratoMeses(c),
        });
      } catch(err){
        console.error("Erro ao registrar a vigência do contrato:", err);
        avisos.push(`Não consegui registrar a vigência de ${nomeLimpo}${err?.code ? ` (${err.code})` : ""}. Ela pode ser informada depois, na aba Renovações.`);
      }
    }

    // --- situação da assinatura ---
    if(alunoId && c.contratoStatus){
      const gravou = await gravarStatusContrato(alunoId, c.contratoStatus);
      if(gravou === "mantido"){
        avisos.push(`${nomeLimpo} já constava com contrato assinado — mantive como assinado.`);
      }
    }
    return { alunoId, acesso };
  };

  /* 1ª parcela já paga no ato (Pix/dinheiro, informada no contrato): lança
     na aba Financeiro do aluno já como "paga". Não duplica se o contrato
     for gerado de novo — se já existe cobrança da mesma competência, só
     marca como paga (caso estivesse pendente) ou deixa como está. */
  const lancarPrimeiraParcelaPaga = async (alunoId, nomeAluno) => {
    const p = contratoPrimeiraParcelaPaga(c);
    if(!p || !alunoId) return;
    if(!p.competencia || !p.valor){
      avisos.push("A 1ª parcela paga não foi lançada no Financeiro: faltou o mês de referência ou o valor da parcela.");
      return;
    }
    try {
      const ref = doc(db, "alunos", alunoId);
      const snap = await getDoc(ref);
      const atuais = Array.isArray(snap.data()?.financeiro?.mensalidades)
        ? snap.data().financeiro.mensalidades.map(normalizeMensalidade) : [];
      const existente = atuais.find(m => m.competencia === p.competencia);
      let lista;
      if(existente && existente.status === "pago"){
        avisos.push(`Financeiro de ${nomeAluno}: a parcela de ${p.competencia} já constava como paga — não lancei de novo.`);
        return;
      } else if(existente){
        lista = atuais.map(m => m.id === existente.id
          ? { ...m, status: "pago", formaPagamento: p.formaPagamento, dataPagamento: p.dataPagamento || dataDeHojeISO() }
          : m);
      } else {
        lista = [...atuais, normalizeMensalidade({
          competencia: p.competencia, valor: p.valor, vencimento: p.vencimento,
          status: "pago", formaPagamento: p.formaPagamento,
          dataPagamento: p.dataPagamento || dataDeHojeISO(),
          criadoEm: dataDeHojeISO(),
        })];
      }
      await updateDoc(ref, { "financeiro.mensalidades": lista });
      const local = (state.instAlunos || []).find(a => a.id === alunoId);
      if(local){ local.financeiro = local.financeiro || {}; local.financeiro.mensalidades = lista; }
      avisos.push(`1ª parcela (${p.competencia}) lançada no Financeiro de ${nomeAluno} como paga via ${p.formaPagamento === "pix" ? "Pix" : "dinheiro"}.`);
    } catch(err){
      console.error("Erro ao lançar a 1ª parcela paga no Financeiro:", err);
      avisos.push(`Não consegui lançar a 1ª parcela no Financeiro de ${nomeAluno}${err?.code ? ` (${err.code})` : ""}. Lance à mão pela ficha do aluno.`);
    }
  };

  const r1 = await processarAluno({
    nome: c.alunoNome, nascimento: c.alunoNascimento, contato: c.contatoAluno,
    emailCampo: "emailAluno", senhaCampo: "senhaAluno",
  });
  resultado.aluno = r1.acesso;
  resultado.alunoId = r1.alunoId;
  // Contrato com irmãos: o valor da parcela é do contrato inteiro, então
  // lança só no 1º aluno pra não contar a mesma parcela duas vezes.
  await lancarPrimeiraParcelaPaga(r1.alunoId, String(c.alunoNome || "").trim());
  const alunosIds = [r1.alunoId];
  const nomesAlunos = [String(c.alunoNome || "").trim()];

  if(contratoTemSegundoAluno(c)){
    const r2 = await processarAluno({
      nome: c.aluno2Nome, nascimento: c.aluno2Nascimento, contato: c.contatoAluno2,
      emailCampo: "emailAluno2", senhaCampo: "senhaAluno2",
    });
    resultado.aluno2 = r2.acesso;
    resultado.alunoId2 = r2.alunoId;
    alunosIds.push(r2.alunoId);
    nomesAlunos.push(String(c.aluno2Nome || "").trim());
  }
  const idsDosAlunos = alunosIds.filter(Boolean);
  const nomesDosAlunos = nomesAlunos.join(" e ");

  // --- responsável (principal + outros) ---
  // Mesmo caminho para todos: se já existe um cadastro com esse nome na
  // unidade, só vincula o(s) aluno(s) a ele; senão cria cadastro (e login,
  // quando há e-mail e senha). `parentesco` é "mae" | "pai" | "responsavel_legal".
  const processarResponsavel = async ({ nome, contato, parentesco, email, senha, aoMudarEmail }) => {
    const nomeLimpo = String(nome || "").trim();
    const emailDigitado = String(email || "").trim();
    const respExistente = (state.gestaoResponsaveis || [])
      .find(r => normalizarNome(r.nome) === normalizarNome(nomeLimpo));

    if(respExistente){
      const vinculos = [...new Set([...respExistente.alunosIds, ...idsDosAlunos])];
      await updateDoc(doc(db, "responsaveis", respExistente.id), {
        alunosIds: vinculos,
        contato: contato || respExistente.contato || "",
        ...(parentesco ? { parentesco } : {}),
      });
      if(respExistente.uid){
        await updateDoc(doc(db, "usuarios", respExistente.uid), { alunosIds: vinculos });
      }
      respExistente.alunosIds = vinculos;
      if(parentesco) respExistente.parentesco = parentesco;
      avisos.push(`${nomeLimpo} já era cadastrado(a) — vinculei ${nomesDosAlunos} ao acesso que ele(a) já tem.`);
      return null;
    }

    // Novo curso não cria responsável nem login.
    if(c.novoCurso){
      avisos.push(`Não encontrei o cadastro de ${nomeLimpo} entre os responsáveis — o contrato saiu normalmente, mas nenhum login novo foi criado.`);
      return null;
    }

    const criadoResp = await criarUsuarioNaInstituicao({
      role: "responsavel",
      nome: nomeLimpo,
      escolaId,
      contato: contato || "",
      parentesco: parentesco || "",
      alunosIds: idsDosAlunos,
      email: emailDigitado,
      senha,
      emailsAlternativos: variantesDeEmail(nomeLimpo, DOMINIO_RESPONSAVEL),
    });
    let acesso = null;
    if(criadoResp.email){
      acesso = { email: criadoResp.email, senha };
      if(criadoResp.uid) await marcarSenhaProvisoria(criadoResp.uid);
      if(criadoResp.email !== emailDigitado){
        avisos.push(`Já existia um login "${emailDigitado}", então ${nomeLimpo} ficou com "${criadoResp.email}".`);
        if(aoMudarEmail) aoMudarEmail(criadoResp.email);
      }
    }
    // Mesma lógica do aluno: registra localmente pra um segundo irmão,
    // já no mesmo lote, encontrar esse responsável e só vincular, em
    // vez de criar um cadastro (e um login) duplicado pra ele(a).
    if(state.gestaoResponsaveis){
      state.gestaoResponsaveis.push({
        id: criadoResp.responsavelId, nome: nomeLimpo,
        contato: contato || "", email: criadoResp.email || "",
        parentesco: parentesco || "",
        alunosIds: idsDosAlunos, uid: criadoResp.uid || null,
      });
    }
    return acesso;
  };

  if(!c.semResponsavel && c.respNome.trim()){
    resultado.responsavel = await processarResponsavel({
      nome: c.respNome, contato: c.contatoResp, parentesco: c.respParentesco,
      email: c.emailResp, senha: c.senhaResp,
      aoMudarEmail: (novo) => { c.emailResp = novo; },
    });

    // outros responsáveis do mesmo aluno (ignora linha vazia e nome repetido)
    resultado.extras = [];
    const nomesVistos = new Set([normalizarNome(c.respNome)]);
    for(const e of (c.respsExtras || [])){
      const nomeExtra = String(e.nome || "").trim();
      if(!nomeExtra || nomesVistos.has(normalizarNome(nomeExtra))) continue;
      nomesVistos.add(normalizarNome(nomeExtra));
      const acessoExtra = await processarResponsavel({
        nome: nomeExtra, contato: e.contato, parentesco: e.parentesco,
        email: e.email, senha: e.senha,
        aoMudarEmail: (novo) => { e.email = novo; },
      });
      if(acessoExtra) resultado.extras.push({ nome: nomeExtra, contato: e.contato || "", acesso: acessoExtra });
    }
  }

  return resultado;
}

/* Situação da assinatura do contrato, guardada no próprio cadastro do
   aluno ("assinado" | "pendente"). Um contrato que já constava como
   assinado nunca volta a "pendente" só porque outro PDF foi importado.
   Devolve "mantido" quando ignorou o rebaixamento, "ok" quando gravou. */
async function gravarStatusContrato(alunoId, status, extras = {}){
  const aluno = (state.instAlunos || []).find(a => a.id === alunoId);
  if(status === "pendente" && aluno?.contratoStatus === "assinado") return "mantido";
  const dados = { contratoStatus: status, ...extras };
  await updateDoc(doc(db, "alunos", alunoId), dados);
  if(aluno) Object.assign(aluno, dados);
  return "ok";
}

/* Guarda (ou atualiza) a vigência do contrato de um curso no cadastro do aluno.
   Mesmo curso = mesma matrícula: gerar de novo só atualiza as datas e mantém
   o histórico de renovações. */
async function registrarMatricula(alunoId, { curso, inicio, termino, meses }){
  const ref = doc(db, "alunos", alunoId);
  const snap = await getDoc(ref);
  const atuais = normalizarMatriculas(snap.data()?.matriculas);
  const chave = normalizarNome(curso);
  const existente = atuais.find(m => normalizarNome(m.curso) === chave);
  const lista = existente
    ? atuais.map(m => m === existente
        ? { ...m, inicio: inicio || m.inicio, termino, meses: Number(meses) || m.meses }
        : m)
    : [...atuais, {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        curso, inicio: inicio || "", termino, meses: Number(meses) || 0,
        criadoEm: dataDeHojeISO(), renovacoes: [],
      }];
  await updateDoc(ref, { matriculas: lista });
  const local = (state.instAlunos || []).find(a => a.id === alunoId);
  if(local) local.matriculas = lista;
}

/* Renovação: estende a vigência, deixa editar os valores (reajuste) e, por padrão,
   gera o contrato renovado em PDF, que volta pra "Aguardando assinatura" (com backup
   no sistema e cópia neste computador). Não cria cadastro nem login. */

/* CNPJ da unidade selecionada (mesma regra do "Novo curso"). */
function cnpjPreferidoDaEscola(){
  const nomeEscola = (state.data.escolas?.[state.escolaSelecionadaId]?.nome || "").toLowerCase();
  return nomeEscola.includes("prata") ? "46.616.889/0001-37"
    : nomeEscola.includes("salto") ? "49.080.272/0001-38" : "";
}

/* true quando a data de nascimento (AAAA-MM-DD) indica 18 anos ou mais. Sem data = não sabe (false). */
function alunoEhMaiorDeIdade(nascimentoISO){
  const idade = idadeEmAnos(nascimentoISO);
  return idade !== null && idade >= 18;
}

/* Quando não existe contrato anterior gerado pelo sistema: monta o que dá a partir do cadastro. */
function baseSinteticaDoAluno(aluno){
  const base = {
    alunoNome: aluno.nome, alunoNascimento: aluno.nascimento || "", contatoAluno: aluno.contato || "",
    respsExtras: [],
  };
  const resps = alunoEhMaiorDeIdade(aluno.nascimento) ? [] : (state.gestaoResponsaveis || []).filter(x => (x.alunosIds || []).includes(aluno.id));
  if(alunoEhMaiorDeIdade(aluno.nascimento)) base.semResponsavel = true;
  if(resps[0]){
    base.respNome = resps[0].nome || ""; base.contatoResp = resps[0].contato || "";
    base.respParentesco = resps[0].parentesco || "";
  }
  base.respsExtras = resps.slice(1).map(x => ({
    nome: x.nome || "", parentesco: x.parentesco || "", contato: x.contato || "", email: "", senha: "",
  }));
  const cnpj = cnpjPreferidoDaEscola();
  if(cnpj) base.cnpj = cnpj;
  return base;
}

/* Última mensalidade lançada no Financeiro do aluno -> valor, dia de vencimento e forma
   de pagamento (usado quando não há contrato anterior com valores). null se não houver. */
function valoresDoFinanceiroDoAluno(aluno){
  const lista = (aluno.financeiro?.mensalidades || [])
    .filter(m => Number(m.valor) > 0 && m.competencia)
    .sort((a, b) => String(b.competencia).localeCompare(String(a.competencia)));
  if(!lista.length) return null;
  const ult = lista[0];
  const fmt = String(ult.formaPagamento || "").toLowerCase();
  const forma = fmt.includes("pix") ? "PIX" : fmt.includes("din") ? "DINHEIRO"
    : fmt.includes("cart") ? "CARTÃO" : "BOLETO";
  const dia = Number(String(ult.vencimento || "").slice(8, 10));
  const out = {
    valorParcelaDemais: (Math.round(Number(ult.valor) * 100) / 100).toFixed(2).replace(".", ","),
    formaPagamento: forma,
  };
  if(dia >= 1 && dia <= 31) out.primeiroVencimento = `2000-01-${String(dia).padStart(2, "0")}`;
  return out;
}

/* Procura os dados do contrato anterior do aluno (de preferência o do mesmo curso). */
async function buscarBaseDaRenovacao(aluno, curso){
  const escolaId = state.escolaSelecionadaId;
  await carregarContratosGerados(escolaId);
  for(let i = 0; i < 40 && state.contratosGerados.carregando; i++) await new Promise(res => setTimeout(res, 150));
  const alvo = normalizarNome(aluno.nome);
  const doAluno = (state.contratosGerados.itens || []).filter(i => normalizarNome(i.alunos).includes(alvo));
  if(!doAluno.length) return { dados: null, ehSegundo: false };
  const chave = normalizarNome(curso || "");
  const item = (chave && doAluno.find(i => normalizarNome(i.curso) === chave)) || doAluno[0];
  const snap = await getDoc(doc(db, "contratosGerados", item.id));
  const dados = snap.exists() ? (snap.data().dados || null) : null;
  const ehSegundo = !!dados?.segundoAluno && normalizarNome(dados.aluno2Nome || "") === alvo;
  return { dados, ehSegundo };
}

/* Busca o contrato anterior e preenche valores/dados da janela. Pode ser chamado de novo
   quando a pessoa troca o contrato que está renovando. */
async function carregarBaseRenovacao(){
  const r = state.renovacao;
  if(!r.aberto || !r.alunoId) return;
  const aluno = (state.instAlunos || []).find(a => a.id === r.alunoId);
  if(!aluno) return;
  let dados = null, ehSegundo = false;
  try {
    ({ dados, ehSegundo } = await buscarBaseDaRenovacao(aluno, r.curso));
  } catch(err){
    console.warn("Não consegui buscar o contrato anterior:", err?.code || err);
  }
  if(state.renovacao !== r || !r.aberto) return;   // fechou ou abriu outra
  r.baseSintetica = !dados;
  r.baseEhSegundo = ehSegundo;
  const base = dados || baseSinteticaDoAluno(aluno);
  // sem valores no contrato anterior: usa a última mensalidade lançada no Financeiro do aluno
  r.baseFinanceiro = false;
  if(!numeroLimpo(base.valorParcelaDemais) && !numeroLimpo(base.valorCurso)){
    const f = valoresDoFinanceiroDoAluno(aluno);
    if(f){ Object.assign(base, f); r.baseFinanceiro = true; }
  }
  r.cnpj = base.cnpj || cnpjPreferidoDaEscola() || "";
  // Entrou menor e já fez 18: na renovação ele assina por conta própria, sem dados de responsável.
  const nascBase = ehSegundo ? (base.aluno2Nascimento || "") : (base.alunoNascimento || "");
  const nascimento = aluno.nascimento || nascBase;
  const virouMaior = alunoEhMaiorDeIdade(nascimento);
  if(virouMaior){
    base.semResponsavel = true;
    base.respNome = ""; base.contatoResp = ""; base.respParentesco = ""; base.respsExtras = [];
    ["respCpf", "respRg", "respEndereco", "respNumero", "respBairro", "respCidade"].forEach(k => { base[k] = ""; });
  }
  renovacaoAplicarBase(r, base);
  r.alunoMaiorDeIdade = virouMaior;
  if(virouMaior) r.semResponsavel = true;
  r.erro = "";
  render();
}

/* Abre a janela de renovação. `matId` vazio: se o aluno tem contratos registrados,
   já vem o que vence primeiro (dá pra trocar na janela); se não tem, informa na mão. */
function abrirRenovacaoDoAluno(alunoId, matId, meses){
  const aluno = (state.instAlunos || []).find(a => a.id === alunoId);
  if(!aluno) return;
  const lista = aluno.matriculas || [];
  const mat = lista.find(m => m.id === matId)
    || (!matId && lista.length
      ? lista.slice().sort((a, b) => String(a.termino || "9999").localeCompare(String(b.termino || "9999")))[0]
      : null);
  const r = renovacaoEstadoInicial();
  Object.assign(r, {
    aberto: true, alunoId: aluno.id, alunoNome: aluno.nome,
    opcoes: lista.map(m => ({ id: m.id, curso: m.curso, termino: m.termino })),
    matriculaId: mat?.id || "", curso: mat?.curso || "", terminoAtual: mat?.termino || "",
    meses: meses === "12" ? "12" : "6",
  });
  renovacaoRecalcular(r, "terminoAtual");
  state.renovacao = r;
  render();
  carregarBaseRenovacao();
}

async function salvarRenovacao(){
  const r = state.renovacao;
  const hoje = dataDeHojeISO();
  const problema = renovacaoValidar(r, { hoje });
  if(problema){ r.erro = problema; render(); return; }
  r.salvando = true; r.erro = ""; r.etapa = r.gerarContrato ? "Gerando o PDF do contrato…" : "Salvando…";
  // pede acesso à pasta do computador agora, enquanto o clique ainda vale
  const permissaoPasta = r.gerarContrato ? prepararPasta().catch(() => false) : null;
  render();

  const escolaId = state.escolaSelecionadaId;
  let contratoSalvo = null;
  try {
    // 1) contrato renovado em PDF (se falhar aqui, nada foi gravado ainda)
    let c = null, arquivo = null, geradoId = "";
    if(r.gerarContrato){
      c = contratoDeRenovacao(r, { hoje });
      arquivo = await gerarPdfDoContrato(c, "renovacao");
      await permissaoPasta;
    }

    const ref = doc(db, "alunos", r.alunoId);
    const snap = await getDoc(ref);
    const dados = snap.data() || {};
    const atuais = normalizarMatriculas(dados.matriculas);
    const meses = renovacaoMeses(r);

    // 2) PDF entra como "pendente" (volta pra assinatura) + backup do contrato gerado
    let copiaLocalTxt = "";
    if(arquivo){
      r.etapa = "Guardando o contrato no sistema…"; render();
      contratoSalvo = await salvarContratoPdf({ alunoId: r.alunoId, escolaId, arquivo, status: "pendente" });
      copiaLocalTxt = contratoSalvo.copiaLocal ? resumoCopiaLocal(contratoSalvo.copiaLocal) : "";
      try { geradoId = (await salvarBackupContratoGerado(c)) || ""; }
      catch(err){ console.warn("Backup do contrato renovado falhou:", err?.code || err); copiaLocalTxt += " (O backup em HTML não ficou guardado, mas o PDF está salvo.)"; }
    }

    // 3) vigência + histórico (com os valores e o contrato novo)
    r.etapa = "Atualizando a vigência…"; render();
    const registro = {
      em: hoje, meses, de: r.terminoAtual, ate: r.novoTermino, obs: String(r.obs || "").trim(),
      valorCurso: numeroLimpo(r.valorCurso), numParcelas: Number(r.numParcelas) || 0,
      valorParcela: numeroLimpo(r.valorParcelaDemais), reajustePct: numeroLimpo(r.reajustePct),
      contratoId: contratoSalvo?.id || "",
      geradoId, competencias: [],
    };
    const existente = atuais.find(m => m.id === r.matriculaId)
      || atuais.find(m => normalizarNome(m.curso) === normalizarNome(r.curso));
    const lista = existente
      ? atuais.map(m => m === existente ? { ...m, termino: r.novoTermino, renovacoes: [...m.renovacoes, registro] } : m)
      : [...atuais, {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          curso: r.curso, inicio: "", termino: r.novoTermino, meses: 0, criadoEm: hoje, renovacoes: [registro],
        }];

    const atualizacao = { matriculas: lista };
    if(r.gerarContrato) atualizacao.contratoEnviadoEm = "";   // contrato novo: ainda não foi enviado
    let novasMensalidades = [];
    let todasMensalidades = null;
    if(r.lancarFinanceiro){
      const parcelas = renovacaoParcelas(r);
      const atuaisMens = Array.isArray(dados.financeiro?.mensalidades)
        ? dados.financeiro.mensalidades.map(normalizeMensalidade) : [];
      const competencias = new Set(atuaisMens.map(m => m.competencia));
      novasMensalidades = parcelas
        .filter(p => !competencias.has(p.competencia))
        .map(p => normalizeMensalidade({ ...p, status: "pendente", criadoEm: hoje }));
      registro.competencias = novasMensalidades.map(m => m.competencia);
      if(novasMensalidades.length){
        todasMensalidades = [...atuaisMens, ...novasMensalidades];
        atualizacao["financeiro.mensalidades"] = todasMensalidades;
      }
    }
    await updateDoc(ref, atualizacao);

    const local = (state.instAlunos || []).find(a => a.id === r.alunoId);
    if(local){
      local.matriculas = lista;
      if(r.gerarContrato) local.contratoEnviadoEm = "";
      if(todasMensalidades){ local.financeiro = local.financeiro || {}; local.financeiro.mensalidades = todasMensalidades; }
    }

    // 4) resumo do aluno: com contrato pendente, volta a "aguardando assinatura"
    if(contratoSalvo){
      try { await sincronizarResumoContratos(r.alunoId, escolaId); }
      catch(err){ console.warn("Não consegui atualizar o resumo de contratos:", err?.code || err); }
    }

    state.instituicaoMensagem = `Renovação de ${r.alunoNome} (${r.curso}) registrada: nova vigência até ${formatarDataBr(r.novoTermino)}.`
      + (contratoSalvo ? ` Contrato renovado gerado em PDF e enviado para “Aguardando assinatura”. ${copiaLocalTxt}` : "")
      + (r.lancarFinanceiro ? ` ${novasMensalidades.length} mensalidade(s) lançada(s) no Financeiro.` : "");
    state.renovacao = renovacaoEstadoInicial();
    if(contratoSalvo){
      state.contratosTab = "pendentes";
      carregarContratosDaEscola(escolaId, true);
    }
  } catch(err){
    console.error("Erro ao renovar contrato:", err);
    r.salvando = false; r.etapa = "";
    if(err?.message === "html2pdf-ausente"){
      r.erro = "A biblioteca que gera o PDF não carregou (internet?). Recarregue a página e tente de novo — ou desmarque “Gerar o contrato renovado em PDF” para renovar só a vigência.";
    } else if(contratoSalvo){
      r.erro = `O contrato renovado foi salvo em “Aguardando assinatura”, mas não consegui atualizar a vigência${err?.code ? ` (${err.code})` : ""}. Feche esta janela e confira a aba Aguardando assinatura; renove a vigência de novo desmarcando “Gerar o contrato” (assim não duplica o PDF).`;
      carregarContratosDaEscola(escolaId, true);
    } else {
      r.erro = err?.code === "permission-denied"
        ? "O Firestore recusou a gravação (permission-denied). Fale com quem cuida das regras do banco."
        : `Não consegui salvar a renovação agora${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
    }
  } finally {
    render();
  }
}


/* Desfaz a ÚLTIMA renovação de uma matrícula: apaga o contrato renovado (PDF + backup),
   devolve a vigência anterior e tira do Financeiro as mensalidades que a renovação lançou
   (só as que ainda estão pendentes e sem boleto/Pix anexado). */
async function desfazerRenovacao(alunoId, matId){
  const escolaId = state.escolaSelecionadaId;
  const ref = doc(db, "alunos", alunoId);
  const snap = await getDoc(ref);
  const dados = snap.data() || {};
  const atuais = normalizarMatriculas(dados.matriculas);
  const mat = atuais.find(m => m.id === matId);
  if(!mat || !mat.renovacoes.length) throw new Error("sem-renovacao");
  const reg = mat.renovacoes[mat.renovacoes.length - 1];

  // 1) PDF do contrato renovado
  if(reg.contratoId){
    let meta = acharContratoSalvo(reg.contratoId);
    if(!meta){
      const cs = await getDoc(doc(db, "contratos", reg.contratoId));
      if(cs.exists()) meta = { id: cs.id, partes: Number(cs.data().partes) || 1 };
    }
    if(meta) await excluirContratoSalvo({ ...meta, alunoId, escolaId });
  }

  // 2) backup do contrato gerado (renovações antigas não guardaram o id: acha pelo aluno + dia + curso)
  let geradoId = reg.geradoId;
  if(!geradoId){
    try {
      await carregarContratosGerados(escolaId);
      const alvo = normalizarNome(dados.nome || "");
      const cand = (state.contratosGerados.itens || []).filter(i =>
        normalizarNome(i.alunos).includes(alvo) && String(i.geradoEm).slice(0, 10) === reg.em
        && normalizarNome(i.curso) === normalizarNome(mat.curso));
      if(cand.length === 1) geradoId = cand[0].id;
    } catch(err){ console.warn("Não consegui localizar o backup da renovação:", err?.code || err); }
  }
  if(geradoId){
    const batch = writeBatch(db);
    batch.delete(doc(db, "contratosGeradosHtml", geradoId));
    batch.delete(doc(db, "contratosGerados", geradoId));
    await batch.commit();
    state.contratosGerados.itens = (state.contratosGerados.itens || []).filter(i => i.id !== geradoId);
  }

  // 3) vigência anterior + histórico + mensalidades que a renovação lançou
  const lista = atuais.map(m => m.id === matId
    ? { ...m, termino: reg.de || m.termino, renovacoes: m.renovacoes.slice(0, -1) } : m);
  const atualizacao = { matriculas: lista };
  let mensRestantes = null;
  if(reg.competencias.length && Array.isArray(dados.financeiro?.mensalidades)){
    const comp = new Set(reg.competencias);
    const todas = dados.financeiro.mensalidades.map(normalizeMensalidade);
    mensRestantes = todas.filter(m => !(comp.has(m.competencia) && m.status === "pendente"
      && !m.boletoPdfDados && !m.boletoArquivoId && !m.pixCopiaCola && !m.codigoBarras && !m.linkPagamento));
    if(mensRestantes.length !== todas.length) atualizacao["financeiro.mensalidades"] = mensRestantes;
    else mensRestantes = null;
  }
  await updateDoc(ref, atualizacao);
  const local = (state.instAlunos || []).find(a => a.id === alunoId);
  if(local){
    local.matriculas = lista;
    if(mensRestantes){ local.financeiro = local.financeiro || {}; local.financeiro.mensalidades = mensRestantes; }
  }
  try { await sincronizarResumoContratos(alunoId, escolaId); }
  catch(err){ console.warn("Não consegui atualizar o resumo de contratos:", err?.code || err); }
  carregarContratosDaEscola(escolaId, true);
  return { reg, mensRemovidas: mensRestantes ? reg.competencias.length : 0 };
}

/* Seção "Renovações" da ficha do aluno: renovar e desfazer a última renovação. */
function renovacoesAlunoSection(aluno){
  const mats = aluno.matriculas || [];
  const ocupado = !!state.renovDesfazendo;
  const blocos = mats.map(m => {
    const ult = m.renovacoes[m.renovacoes.length - 1];
    const hist = m.renovacoes.length
      ? `<div style="margin-top:6px;display:flex;flex-direction:column;gap:3px;">${m.renovacoes.map((x, i) =>
          `<span class="renov-historico">${i === m.renovacoes.length - 1 ? "▸ " : ""}Renovado em ${escapeHtml(formatarDataBr(x.em))} (+${x.meses} ${x.meses === 1 ? "mês" : "meses"})${x.ate ? ` · até ${escapeHtml(formatarDataBr(x.ate))}` : ""}</span>`).join("")}</div>`
      : `<p class="section-eyebrow" style="margin:4px 0 0;">Nenhuma renovação registrada.</p>`;
    return `
      <div class="contrato-aviso" style="margin-bottom:10px;">
        <strong>${escapeHtml(m.curso || "Curso")}</strong>
        <span style="display:block;font-size:12.5px;">${m.termino ? `Vigência até ${escapeHtml(formatarDataBr(m.termino))}` : "Sem data de término"}</span>
        ${hist}
        <div style="margin-top:10px;display:flex;flex-wrap:wrap;gap:8px;">
          <button type="button" class="aniversario-btn" data-action="renovar-abrir" data-aluno="${escapeHtml(aluno.id)}" data-mat="${escapeHtml(m.id)}" data-meses="6">Renovar 6 meses</button>
          <button type="button" class="aniversario-btn" data-action="renovar-abrir" data-aluno="${escapeHtml(aluno.id)}" data-mat="${escapeHtml(m.id)}" data-meses="12">Renovar 1 ano</button>
          ${ult ? `<button type="button" class="attendance-btn" data-action="renov-desfazer" data-aluno="${escapeHtml(aluno.id)}" data-mat="${escapeHtml(m.id)}" ${ocupado ? "disabled" : ""}>${ICONS.trash} ${state.renovDesfazendo === m.id ? "Desfazendo…" : "Excluir última renovação"}</button>` : ""}
        </div>
      </div>`;
  }).join("");
  const vazio = mats.length ? "" : `
      <div class="contrato-aviso">Nenhum contrato com vigência registrada.
        <div style="margin-top:10px;display:flex;flex-wrap:wrap;gap:8px;">
          <button type="button" class="aniversario-btn" data-action="renovar-abrir" data-aluno="${escapeHtml(aluno.id)}" data-mat="" data-meses="6">Registrar e renovar 6 meses</button>
          <button type="button" class="aniversario-btn" data-action="renovar-abrir" data-aluno="${escapeHtml(aluno.id)}" data-mat="" data-meses="12">Registrar e renovar 1 ano</button>
        </div>
      </div>`;
  return `
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Renovações</h3>
        ${blocos}${vazio}
        ${state.renovDesfazErro ? `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin-top:8px;">${escapeHtml(state.renovDesfazErro)}</p>` : ""}
        ${state.renovDesfazMsg ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(state.renovDesfazMsg)}</p>` : ""}
      </div>`;
}

/* Dados do último contrato gerado para o aluno (CPF, RG, endereço, CNPJ…),
   pra o formulário de novo curso já vir preenchido. null se não houver. */
async function buscarDadosDoUltimoContrato(aluno){
  const escolaId = state.escolaSelecionadaId;
  await carregarContratosGerados(escolaId);
  const alvo = normalizarNome(aluno.nome);
  const item = (state.contratosGerados.itens || []).find(i => normalizarNome(i.alunos).includes(alvo));
  if(!item) return null;
  const snap = await getDoc(doc(db, "contratosGerados", item.id));
  return snap.exists() ? (snap.data().dados || null) : null;
}

async function abrirNovoCurso(alunoId){
  const aluno = (state.instAlunos || []).find(a => a.id === alunoId);
  if(!aluno) return;
  const c = contratoEstadoInicial();
  c.aberto = true;
  c.novoCurso = true;
  c.alunoExistenteId = aluno.id;
  c.criarAcessos = false;
  c.alunoNome = aluno.nome;
  c.alunoNascimento = aluno.nascimento || "";
  c.contatoAluno = aluno.contato || "";

  const resps = (state.gestaoResponsaveis || []).filter(r => (r.alunosIds || []).includes(aluno.id));
  if(resps[0]){
    c.respNome = resps[0].nome || "";
    c.contatoResp = resps[0].contato || "";
    c.respParentesco = resps[0].parentesco || "";
  }
  c.respsExtras = resps.slice(1).map(r => ({
    nome: r.nome || "", parentesco: r.parentesco || "", contato: r.contato || "", email: "", senha: "",
  }));

  const nomeEscola = (state.data.escolas?.[state.escolaSelecionadaId]?.nome || "").toLowerCase();
  const preferido = nomeEscola.includes("prata") ? "46.616.889/0001-37"
    : nomeEscola.includes("salto") ? "49.080.272/0001-38" : "";
  if(preferido) contratoAplicarEmpresa(c, preferido);
  c.dataAssinatura = dataDeHojeISO();
  contratoRecalcular(c);

  state.contrato = c;
  render();
  garantirPessoasDaUnidade();

  // completa CPF, RG, endereço etc. com o último contrato gerado, sem sobrescrever nada
  try {
    const d = await buscarDadosDoUltimoContrato(aluno);
    if(!d || state.contrato !== c) return;
    const ehSegundo = !!d.segundoAluno && normalizarNome(d.aluno2Nome || "") === normalizarNome(aluno.nome);
    const pegar = (campo, valor) => { if(valor && !c[campo]) c[campo] = valor; };
    pegar("alunoCpf", ehSegundo ? d.aluno2Cpf : d.alunoCpf);
    pegar("alunoRg", ehSegundo ? d.aluno2Rg : d.alunoRg);
    pegar("alunoNascimento", ehSegundo ? d.aluno2Nascimento : d.alunoNascimento);
    ["alunoEndereco", "alunoNumero", "alunoBairro", "alunoCidade",
     "respCpf", "respRg", "respEndereco", "respNumero", "respBairro", "respCidade",
     "respParentesco", "contatoResp"].forEach(k => pegar(k, d[k]));
    if(!c.respNome && d.respNome){ c.respNome = d.respNome; }
    if(d.semResponsavel && !c.respNome) c.semResponsavel = true;
    // só troca o CNPJ se a pessoa ainda não começou a preencher o curso novo
    if(d.cnpj && d.cnpj !== c.cnpj && !c.curso && !c.valorCurso) contratoAplicarEmpresa(c, d.cnpj);
    pegar("foro", d.foro);
    render();
  } catch(err){
    console.warn("Não consegui puxar os dados do último contrato:", err?.code || err);
  }
}

async function marcarContratoEnviado(alunoId){
  try {
    await updateDoc(doc(db, "alunos", alunoId), { contratoEnviadoEm: dataDeHojeISO() });
    const aluno = (state.instAlunos || []).find(a => a.id === alunoId);
    if(aluno) aluno.contratoEnviadoEm = dataDeHojeISO();
  } catch(err){
    console.warn("Não consegui registrar o envio do contrato:", err?.code || err);
  }
}

/* Deixa marcado no cadastro que a senha atual é a provisória de 6
   dígitos, sorteada na geração do contrato. Serve de registro pra
   secretaria (e abre caminho pra, no futuro, o app pedir a troca já no
   primeiro acesso). Se a gravação falhar, não atrapalha o resto. */
async function marcarSenhaProvisoria(uid){
  try {
    await updateDoc(doc(db, "usuarios", uid), { senhaProvisoria: true });
  } catch(err){
    console.warn("Não consegui marcar a senha como provisória:", err?.code || err);
  }
}

/* Traduz o tropeço mais comum na criação dos acessos (e-mail repetido)
   numa frase que diga o que fazer, em vez do código cru do Firebase. */
function mensagemErroAcessosContrato(err){
  if(err?.code === "auth/email-already-in-use"){
    return "Todas as variações de login para esse nome já estão em uso. Use o botão \"Gerar outro\" e tente novamente — o contrato em si já está pronto na outra aba.";
  }
  if(err?.code === "auth/weak-password"){
    return "A senha provisória precisa ter pelo menos 6 caracteres.";
  }
  if(err?.code === "permission-denied"){
    return "O Firestore recusou a gravação dos cadastros (permission-denied). O contrato já está pronto na outra aba; o cadastro precisa ser feito pela aba \"Criar cadastro\".";
  }
  return `Não consegui criar os cadastros agora${err?.code ? ` (${err.code})` : ""}. O contrato já está pronto na outra aba — dá pra cadastrar o aluno depois pela aba "Criar cadastro".`;
}

/* Atualiza nome/disciplinas de um professor em TODOS os lugares onde eles
   ficam guardados: o cadastro "usuarios/{uid}" (fonte usada pelo próprio
   login do professor) e cada doc de vínculo em "escolaProfessores" — um
   por unidade em que ele dá aula, já que a lista da Gestão lê daí (ver
   carregarEquipeDaEscola). Sem atualizar os dois, o nome ficaria
   desatualizado ora no dashboard do professor, ora na lista da Gestão. */
async function salvarEdicaoProfessor(uid, nome, disciplinas, sexo){
  await updateDoc(doc(db, "usuarios", uid), { nome, disciplinas, sexo: sexo || "" });

  // Uma consulta POR unidade da equipe logada, sempre com "escolaId ==".
  // Consultar só por "professorId ==" faz o Firestore recusar a consulta
  // inteira (permission-denied), porque a regra de segurança exige provar
  // o escolaId na própria consulta — e sem ele não dá pra provar nada.
  const escolasIds = Object.keys(state.data.escolas || {});
  const resultados = await Promise.all(escolasIds.map(escolaId => getDocs(query(
    collection(db, "escolaProfessores"),
    where("escolaId", "==", escolaId),
    where("professorId", "==", uid),
  ))));
  const vinculos = resultados.flatMap(snap => snap.docs);
  await Promise.all(vinculos.map(d => updateDoc(d.ref, { nome, disciplinas, sexo: sexo || "" })));
}

/* Remove um professor de UMA unidade: apaga o vínculo dele em
   "escolaProfessores" pra essa escola e as turmas dele nessa mesma
   escola (senão ficariam turmas "órfãs", sem professor visível pra
   ninguém editar). Se essa era a única unidade em que ele dava aula,
   também apaga o cadastro em "usuarios/{uid}".
   Observação: isso NÃO apaga o login dele no Firebase Authentication —
   o SDK do cliente só pode apagar a conta que está logada no momento,
   nunca a de outra pessoa. Pra remover o acesso por completo (o e-mail
   deixar de funcionar), é preciso uma Cloud Function com o Admin SDK, ou
   apagar manualmente pelo Console do Firebase (Authentication > Users). */
async function excluirProfessorDaEscola(uid, escolaId){
  await deleteDoc(doc(db, "escolaProfessores", `${escolaId}_${uid}`));

  const qTurmas = query(collection(db, "turmas"), where("professorId", "==", uid), where("escolaId", "==", escolaId));
  const turmasSnap = await getDocs(qTurmas);
  await Promise.all(turmasSnap.docs.map(d => deleteDoc(d.ref)));

  const qOutrosVinculos = query(collection(db, "escolaProfessores"), where("professorId", "==", uid));
  const outrosSnap = await getDocs(qOutrosVinculos);
  if(outrosSnap.empty){
    await deleteDoc(doc(db, "usuarios", uid));
    // Se a Cloud Function de admin estiver publicada, apaga o login de
    // vez; sem ela, o e-mail continua existindo no Authentication (mas
    // sem cadastro nenhum, então a pessoa entra e não vê dado algum).
    try { await excluirLoginDeOutroUsuario(uid); } catch(_e){ /* segue */ }
  }
}

/* ------------------------------------------------------------------
   TRANSFERÊNCIA DE TURMA (E DAS CHAMADAS) PARA OUTRO PROFESSOR
   Quem faz: a secretaria (Professores › abrir o professor › Transferir,
   Turmas › abrir a turma › Transferir, ou trocando o professor em
   Horários › Editar turma).

   O que muda:
     · turmas/{id}.professorId passa a ser o novo professor;
     · turmas/{id}.professorDesde = data em que ele assume (ou "" quando
       a secretaria escolhe levar todo o histórico);
     · turmas/{id}.historicoProfessores ganha uma linha com quem saiu e
       até quando respondeu pela turma (ver professorDaTurmaNaData);
     · registrosAula e presencasAluno da turma — a partir da data (ou
       todas) — passam a ter o professorId/professorNome do novo
       professor. É isso que faz ele enxergar as chamadas em Relatórios
       e não ver como "pendente" uma aula que o anterior já registrou;
     · horariosExcecoes da turma (remarcações, reposições) a partir da
       data vão junto, pra aparecerem na agenda do novo professor.
   Aulas sem chamada antes da data ficam com a secretaria (Registrar
   histórico de chamada) — o professor novo não responde por elas.
   ------------------------------------------------------------------ */
async function atualizarDocsEmLotes(docs, patch){
  for(let i = 0; i < docs.length; i += 100){   // lotes menores: cada gravação passa pelas regras do Firestore
    const lote = writeBatch(db);
    docs.slice(i, i + 100).forEach(d => lote.update(d.ref, patch));
    await lote.commit();
  }
}

async function transferirTurmaDeProfessor(turma, { novoProfessorId, aPartirDe, levar }){
  const hoje = dataDeHojeISO();
  const antigoId = turma.professorId || "";
  const professores = state.gestaoProfessores || [];
  const novo = professores.find(p => p.id === novoProfessorId);
  const antigo = professores.find(p => p.id === antigoId);
  if(!novo) throw new Error("Escolha o novo professor.");
  if(novoProfessorId === antigoId) throw new Error(`A turma ${turma.nome} já é desse professor.`);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(aPartirDe || "") || aPartirDe > hoje) throw new Error("Escolha a data em que o novo professor assume (hoje ou um dia que já passou).");

  const todas = levar === "todas";
  const entra = (data) => todas || (!!data && data >= aPartirDe);
  const agora = new Date().toISOString();
  const resultado = { turmaId: turma.id, turma: turma.nome || "Turma", chamadas: 0, presencas: 0, agenda: 0, avisos: [] };
  const escolaId = turma.escolaId || state.escolaSelecionadaId;

  // 1) Chamadas da turma (um documento por dia)
  const regs = await getDocs(query(collection(db, "registrosAula"), where("escolaId", "==", escolaId), where("turmaId", "==", turma.id)));
  const regsQueVao = regs.docs.filter(d => entra(d.data().data));
  await atualizarDocsEmLotes(regsQueVao, { professorId: novoProfessorId, professorNome: novo.nome || "", transferidoDeId: antigoId, transferidoEm: agora });
  resultado.chamadas = regsQueVao.length;

  // 2) Cópia por aluno (calendário da família) — mesmo professor da chamada
  try {
    const pres = await getDocs(query(collection(db, "presencasAluno"), where("escolaId", "==", escolaId), where("turmaId", "==", turma.id)));
    const presQueVao = pres.docs.filter(d => entra(d.data().data));
    await atualizarDocsEmLotes(presQueVao, { professorId: novoProfessorId, professorNome: novo.nome || "" });
    resultado.presencas = presQueVao.length;
  } catch(err){
    console.warn("Transferência: não deu para atualizar o professor no calendário das famílias.", err?.code);
    resultado.avisos.push("o nome do professor no calendário das famílias não foi atualizado");
  }

  // 3) Remarcações, reposições e aulas avulsas da turma
  try {
    const exc = await getDocs(query(collection(db, "horariosExcecoes"), where("escolaId", "==", escolaId), where("turmaId", "==", turma.id)));
    const excQueVao = exc.docs.filter(d => {
      const x = d.data();
      if(x.professorId && x.professorId !== antigoId) return false;   // aula com professor próprio (ex.: experimental) não muda
      return entra(x.novaData || x.data || x.dataOriginal || "");
    });
    await atualizarDocsEmLotes(excQueVao, { professorId: novoProfessorId });
    resultado.agenda = excQueVao.length;
  } catch(err){
    console.warn("Transferência: não deu para passar as remarcações da turma.", err?.code);
    resultado.avisos.push("remarcações e reposições continuam no nome do professor anterior");
  }

  // 4) A turma em si — por último, depois que as chamadas já estão com o novo professor
  const historicoProfessores = [...(Array.isArray(turma.historicoProfessores) ? turma.historicoProfessores : []), {
    professorId: antigoId, professorNome: antigo?.nome || "",
    ate: relSomarDias(aPartirDe, -1),
    chamadasLevadas: todas ? "todas" : "a-partir",
    transferidoEm: agora, transferidoPorId: state.authUser?.uid || "", transferidoPorNome: state.perfil?.nome || "Secretaria",
  }];
  const patch = {
    professorId: novoProfessorId,
    professorDesde: todas ? "" : aPartirDe,
    historicoProfessores,
    transferidaEm: agora,
    transferidaPorId: state.authUser?.uid || "",
  };
  await updateDoc(doc(db, "turmas", turma.id), patch);
  Object.assign(turma, patch);
  [state.instTurmas, state.instTurmasArquivadas].forEach(lista => {
    const t = (lista || []).find(x => x.id === turma.id);
    if(t && t !== turma) Object.assign(t, patch);
  });
  return resultado;
}

/* Abre o modal de transferência para uma ou mais turmas do mesmo professor. */
function abrirTransferenciaDeTurmas(turmaIds, origemId, novoProfessorId = ""){
  state.transfTurma = {
    turmaIds: [...new Set(turmaIds)].filter(Boolean), origemId: origemId || "",
    novoProfessorId, aPartirDe: dataDeHojeISO(), levar: "a-partir",
    salvando: false, erro: "", resultado: null,
  };
  const id = state.escolaSelecionadaId;
  if(id && (state.gestaoProfessores === null || state.gestaoEquipeEscolaId !== id) && !state.gestaoEquipeCarregando) carregarEquipeDaEscola(id);
  if(id && (state.instTurmas === null || state.instTurmasEscolaId !== id) && !state.instTurmasCarregando) garantirTurmasDaUnidade();
  render();
}

function turmasParaTransferir(){
  const T = state.transfTurma;
  if(!T) return [];
  const todas = [...(state.instTurmas || []), ...(state.profTurmasModalTurmas || [])];
  return T.turmaIds.map(id => todas.find(t => t.id === id)).filter(Boolean);
}

async function confirmarTransferenciaDeTurmas(){
  const T = state.transfTurma;
  if(!T || T.salvando) return;
  const campoData = document.getElementById("transf-data");
  if(campoData) T.aPartirDe = campoData.value;
  const turmas = turmasParaTransferir();
  if(!turmas.length){ T.erro = "Não achei a turma. Feche e abra de novo."; render(); return; }
  if(!T.novoProfessorId){ T.erro = "Escolha o novo professor."; render(); return; }
  T.salvando = true; T.erro = ""; render();
  const feitos = [], falhas = [];
  for(const turma of turmas){
    try { feitos.push(await transferirTurmaDeProfessor(turma, T)); }
    catch(err){
      console.error("Transferência de turma falhou:", turma.id, err?.code, err);
      falhas.push(`${turma.nome}: ${err?.code ? `não foi possível gravar (${err.code})` : err.message}`);
    }
  }
  T.salvando = false;
  T.resultado = { feitos, falhas };
  // as turmas transferidas saem da lista do professor de origem (modal "Turmas de…")
  const transferidas = new Set(feitos.map(r => r.turmaId));
  if(state.profTurmasModalTurmas && state.profTurmasModalId === T.origemId){
    state.profTurmasModalTurmas = state.profTurmasModalTurmas.filter(t => !transferidas.has(t.id));
  }
  render();
}

function transferirTurmaModal(){
  const T = state.transfTurma;
  if(!T) return "";
  const turmas = turmasParaTransferir();
  const professores = state.gestaoProfessores || [];
  const origem = professores.find(p => p.id === T.origemId);
  const nomeNovo = professores.find(p => p.id === T.novoProfessorId)?.nome || "o novo professor";
  const hoje = dataDeHojeISO();
  const fechar = `<button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="transf-fechar" aria-label="Fechar">${ICONS.close}</button>`;

  if(T.resultado){
    const { feitos, falhas } = T.resultado;
    const linhas = feitos.map(r => `<li><strong>${escapeHtml(r.turma)}</strong>: ${r.chamadas} chamada${r.chamadas === 1 ? "" : "s"} passada${r.chamadas === 1 ? "" : "s"}${r.agenda ? ` · ${r.agenda} remarcaç${r.agenda === 1 ? "ão" : "ões"}` : ""}${r.avisos.length ? ` <span style="color:var(--gold-deep);">(atenção: ${escapeHtml(r.avisos.join("; "))})</span>` : ""}</li>`).join("");
    return `
    <div class="aluno-modal-backdrop" data-action="transf-fechar">
      <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Transferência concluída" data-action="noop">
        <div class="aluno-modal-head"><div><h2>${falhas.length && !feitos.length ? "Transferência não concluída" : "Transferência concluída"}</h2><p class="section-eyebrow" style="margin:2px 0 0;">Para ${escapeHtml(nomeNovo)}</p></div>${fechar}</div>
        <div class="aluno-modal-section">
          ${linhas ? `<ul style="margin:0;padding-left:18px;font-size:13.5px;">${linhas}</ul>` : ""}
          ${falhas.length ? `<p class="teacher-error">${falhas.map(escapeHtml).join("<br>")}</p>` : ""}
          ${feitos.length ? `<p class="section-eyebrow" style="margin-top:10px;">${T.levar === "todas"
            ? `${escapeHtml(nomeNovo)} passa a ver todo o histórico de chamadas e responde pelas pendências dentro do prazo de ${CHAMADA_PRAZO_DIAS} dias.`
            : `${escapeHtml(nomeNovo)} responde pelas chamadas a partir de ${escapeHtml(formatarDataBr(T.aPartirDe))}. Aulas sem chamada antes dessa data ficam com a secretaria (Registrar histórico de chamada).`}</p>` : ""}
          <button type="button" class="teacher-primary-btn" style="margin-top:10px;" data-action="transf-fechar">Fechar</button>
        </div>
      </div>
    </div>`;
  }

  const opcoes = professores.filter(p => p.id !== T.origemId);
  const seletor = state.gestaoEquipeCarregando && !professores.length
    ? `<p class="section-eyebrow">Carregando professores…</p>`
    : opcoes.length
      ? `<select id="transf-professor" class="teacher-text-input">
          <option value="" ${!T.novoProfessorId ? "selected" : ""} disabled>Escolha o novo professor</option>
          ${opcoes.map(p => `<option value="${escapeHtml(p.id)}" ${T.novoProfessorId === p.id ? "selected" : ""}>${escapeHtml(p.nome)}${p.disciplinas?.length ? ` · ${escapeHtml(p.disciplinas.join(", "))}` : ""}</option>`).join("")}
        </select>`
      : `<p class="section-eyebrow">Não há outro professor nesta unidade. Cadastre o novo professor antes de transferir.</p>`;
  const opcaoLevar = (valor, titulo, texto) => `
    <label class="responsavel-vinculo-item" style="align-items:flex-start;">
      <input type="radio" name="transf-levar" data-action="transf-levar" value="${valor}" ${T.levar === valor ? "checked" : ""} />
      <span><strong>${titulo}</strong><br><span style="color:var(--slate);font-size:12.5px;">${texto}</span></span>
    </label>`;

  return `
  <div class="aluno-modal-backdrop" data-action="transf-fechar">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Transferir turma" data-action="noop">
      <div class="aluno-modal-head">
        <div><h2>Transferir ${turmas.length === 1 ? "turma" : `${turmas.length} turmas`}</h2>
          <p class="section-eyebrow" style="margin:2px 0 0;">${escapeHtml(turmas.map(t => t.nome).join(", ") || "—")}${origem ? ` · hoje com ${escapeHtml(origem.nome)}` : ""}</p></div>
        ${fechar}
      </div>
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Novo professor</h3>
        ${seletor}
      </div>
      <div class="aluno-modal-section">
        <h3 class="teacher-label">A partir de quando</h3>
        <input id="transf-data" type="date" class="teacher-text-input" max="${hoje}" value="${escapeHtml(T.aPartirDe)}" />
        <p class="section-eyebrow" style="margin:6px 0 0;">O primeiro dia de aula do novo professor. Pode ser um dia que já passou (ex.: o substituto começou na semana passada).</p>
      </div>
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Chamadas</h3>
        <div class="responsavel-vinculo-list">
          ${opcaoLevar("a-partir", "Só a partir dessa data (recomendado)", "Chamadas feitas a partir da data passam para o novo professor. As de antes continuam no nome do anterior; pendências de antes da data ficam com a secretaria.")}
          ${opcaoLevar("todas", "Levar todo o histórico da turma", `O novo professor passa a ver todas as chamadas da turma e assume as pendências que ainda estão no prazo de ${CHAMADA_PRAZO_DIAS} dias.`)}
        </div>
      </div>
      <div class="aluno-modal-section">
        ${T.erro ? `<p class="teacher-error">${escapeHtml(T.erro)}</p>` : ""}
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="teacher-primary-btn" style="margin-top:0;" data-action="transf-confirmar" ${T.salvando || !opcoes.length ? "disabled" : ""}>${T.salvando ? "Transferindo…" : "Confirmar transferência"}</button>
          <button type="button" class="attendance-btn" data-action="transf-fechar" ${T.salvando ? "disabled" : ""}>Cancelar</button>
        </div>
        <p class="section-eyebrow" style="margin-top:8px;">Alunos, horários e notas da turma não mudam. O professor anterior deixa de ver a turma.</p>
      </div>
    </div>
  </div>`;
}

// Quebra "Seg 14h · Qua 15h" em uma etiqueta por horário (turmas com vários encontros, ex.: Robótica)
function horarioTagsHtml(horario){
  return String(horario || "").split(" · ").map(x => x.trim()).filter(Boolean)
    .map(x => `<span class="turma-card-tag">${ICONS.clock} ${escapeHtml(x)}</span>`).join("");
}

function turmasView(school){
  horarios.preparar();
  let cards;
  if(state.instTurmasCarregando){
    cards = `<div style="padding:20px;font-size:14px;color:var(--slate);">Carregando turmas…</div>`;
  } else if(state.instTurmasErro){
    cards = `<div style="padding:20px;font-size:14px;color:var(--red);">${escapeHtml(state.instTurmasErro)}</div>`;
  } else {
    const turmas = state.instTurmas || [];
    cards = turmas.map(t => {
      const qtdAlunos = (t.alunos || []).length;
      const ativa = t.ativa !== false && !t.desativada;
      return `
      <button type="button" class="turma-card" style="${ativa ? "" : "opacity:.62;"}" data-action="abrir-turma-detalhe" data-id="${escapeHtml(t.id)}">
        <div class="turma-card-head">
          <div>
            <div class="turma-card-nome">${escapeHtml(t.nome)}</div>
            ${t.disciplina ? `<div class="turma-card-disciplina">${escapeHtml(tituloDoCurso(school?.catalogo, t.disciplina))}</div>` : ""}
            ${t.descricao ? `<div class="turma-card-descricao" style="font-size:12.5px;color:var(--slate);margin-top:3px;">${escapeHtml(t.descricao)}</div>` : ""}
          </div>
          <span class="turma-card-chevron">${ICONS.chevronRight}</span>
        </div>
        <div class="turma-card-meta">
          ${horarioTagsHtml(t.horario)}
          ${t.sala ? `<span class="turma-card-tag">Sala ${escapeHtml(t.sala)}</span>` : ""}
          <span class="turma-card-tag">${ICONS.users} ${qtdAlunos} aluno${qtdAlunos===1?"":"s"}</span>
          ${ativa ? "" : `<span class="turma-card-tag">Inativa</span>`}
        </div>
      </button>`;
    }).join("") || `<div class="turmas-empty-state"><strong>Nenhuma turma cadastrada ainda.</strong><span>Use um dos botões acima para criar a primeira turma desta unidade.</span></div>`;
  }

  return `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
      <div>
        <h2 class="section-title" style="margin-bottom:0;">Turmas</h2>
        <p class="section-eyebrow">${escapeHtml(school.nome)} · ${escapeHtml(dataDeHojeExtenso())}</p>
      </div>
      <span style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="attendance-btn hor-btn-repo" style="white-space:nowrap;" data-action="hor-nova-reposicao" title="Aula extra de uma turma — para todos ou um aluno">${ICONS.repor} Reposição</button>
        <button type="button" class="attendance-btn hor-btn-exp" style="white-space:nowrap;" data-action="hor-nova-experimental" title="Aula para quem ainda não é aluno">${ICONS.experimental} Aula experimental</button>
        <button type="button" class="teacher-primary-btn" style="white-space:nowrap;background:#fff;color:var(--ink);border:1px solid rgba(18,32,50,.16);margin-top:0;" data-action="abrir-importar-turmas">${ICONS.upload} Importar turmas (PDF)</button>
        <button type="button" class="attendance-btn" style="white-space:nowrap;" data-action="abrir-arquivadas">Arquivadas${(state.instTurmasArquivadas || []).length ? ` (${state.instTurmasArquivadas.length})` : ""}</button>
        <button type="button" class="teacher-primary-btn" style="white-space:nowrap;margin-top:0;" data-action="abrir-criar-turma">Criar turma</button>
      </span>
    </div>
    ${state.instTurmaStatusErro ? `<p class="teacher-error">${escapeHtml(state.instTurmaStatusErro)}</p>` : ""}
    ${state.instLimpezaAviso ? `<p class="section-eyebrow">${escapeHtml(state.instLimpezaAviso)}</p>` : ""}
    <div class="grid-cards turma-cards-grid">${cards}</div>`;
}

/* ------------------------------------------------------------------
   LIMPEZA DE TURMAS (a cada 30 dias) e TELA "ARQUIVADAS"

   Como o projeto está no plano básico do Firebase (sem Cloud Functions),
   a limpeza roda no navegador da secretaria quando ela abre as turmas
   (uma vez por sessão e por unidade). Regras:
     · turma INATIVA há 30 dias ou SEM ALUNOS há 30 dias é removida da lista;
     · se ela tem histórico (chamadas, notas, boletins ou certificados), é
       ARQUIVADA (arquivada: true) — nada se perde e dá para desarquivar;
     · se não tem histórico nenhum, é EXCLUÍDA.
   Campos de apoio em turmas/{id}: inativadaEm, semAlunosDesde (carimbados
   na primeira vez que a limpeza vê a turma assim), arquivada, arquivadaEm,
   arquivadaMotivo, arquivadaPorId.
   ------------------------------------------------------------------ */
const DIAS_LIMPEZA_TURMA = 30;

async function temHistoricoTurma(escolaId, turmaId){
  try {
    for(const colecao of ["registrosAula", "notasAluno", "boletinsIngles", "certificadosAluno"]){
      const snap = await getDocs(query(collection(db, colecao), where("escolaId", "==", escolaId), where("turmaId", "==", turmaId), limit(1)));
      if(!snap.empty) return true;
    }
    return false;
  } catch(err){
    console.warn("Não deu para conferir o histórico da turma; arquivando por segurança.", err?.code);
    return true;   // na dúvida, arquiva em vez de excluir
  }
}

async function apagarExcecoesDaTurma(escolaId, turmaId){
  try {
    const snap = await getDocs(query(collection(db, "horariosExcecoes"), where("escolaId", "==", escolaId), where("turmaId", "==", turmaId)));
    await Promise.all(snap.docs.map(d => deleteDoc(d.ref)));
  } catch(err){
    console.warn("Não deu para limpar as remarcações da turma excluída.", err?.code);
  }
}

async function limparTurmasInativas(escolaId){
  if(!escolaId || state.instLimpezaEscolaId === escolaId) return;
  const uid = state.authUser?.uid;
  if(!uid || state.perfil?.role !== "instituicao") return;
  state.instLimpezaEscolaId = escolaId;
  const agora = Date.now();
  const iso = new Date(agora).toISOString();
  const limite = DIAS_LIMPEZA_TURMA * 86400000;
  let arquivadas = 0, excluidas = 0;
  for(const t of [...(state.instTurmas || [])]){
    try {
      const inativa = t.ativa === false || !!t.desativada;
      const vazia = (t.alunos || []).length === 0;
      const patch = {};
      if(inativa && !t.inativadaEm && !t.desativadaEm) patch.inativadaEm = iso;
      if(!inativa && t.inativadaEm) patch.inativadaEm = "";
      if(vazia && !t.semAlunosDesde) patch.semAlunosDesde = iso;
      if(!vazia && t.semAlunosDesde) patch.semAlunosDesde = "";
      const baseInativa = inativa ? Date.parse(patch.inativadaEm || t.inativadaEm || t.desativadaEm || "") : NaN;
      const baseVazia = vazia ? Date.parse(patch.semAlunosDesde || t.semAlunosDesde || "") : NaN;
      let motivo = "";
      if(!isNaN(baseInativa) && agora - baseInativa >= limite) motivo = "inativa-30-dias";
      else if(!isNaN(baseVazia) && agora - baseVazia >= limite) motivo = "sem-alunos-30-dias";
      if(!motivo){
        if(Object.keys(patch).length){
          await updateDoc(doc(db, "turmas", t.id), patch);
          Object.assign(t, patch);
        }
        continue;
      }
      if(await temHistoricoTurma(escolaId, t.id)){
        const arq = { ...patch, ativa: false, arquivada: true, arquivadaEm: iso, arquivadaMotivo: motivo, arquivadaPorId: uid };
        await updateDoc(doc(db, "turmas", t.id), arq);
        state.instTurmas = (state.instTurmas || []).filter(x => x.id !== t.id);
        state.instTurmasArquivadas = [...(state.instTurmasArquivadas || []), { ...t, ...arq }];
        arquivadas++;
      } else {
        await deleteDoc(doc(db, "turmas", t.id));
        await apagarExcecoesDaTurma(escolaId, t.id);
        state.instTurmas = (state.instTurmas || []).filter(x => x.id !== t.id);
        excluidas++;
      }
    } catch(err){
      console.error("Limpeza de turma falhou:", t.id, err?.code, err);
    }
  }
  const partes = [];
  if(arquivadas) partes.push(`${arquivadas} turma${arquivadas === 1 ? " arquivada" : "s arquivadas"}`);
  if(excluidas) partes.push(`${excluidas} turma${excluidas === 1 ? " excluída" : "s excluídas"}`);
  state.instLimpezaAviso = partes.length ? `Limpeza automática (30 dias): ${partes.join(" e ")}.` : "";
  render();
}

const ARQ_MOTIVOS = {
  "inativa-30-dias": "Inativa há mais de 30 dias",
  "sem-alunos-30-dias": "Sem alunos há mais de 30 dias",
};

/* Tela "Turmas arquivadas" (secretaria). Para abrir, confirma a senha do
   usuário logado; depois dá para ver os dados, desarquivar ou excluir de vez. */
function turmasArquivadasModal(){
  if(!state.arqAberto) return "";
  const fechar = `<button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="fechar-arquivadas" aria-label="Fechar">${ICONS.close}</button>`;
  if(!state.arqLiberado){
    return `
    <div class="aluno-modal-backdrop" data-action="fechar-arquivadas">
      <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Turmas arquivadas" data-action="noop">
        <div class="aluno-modal-head">
          <div><h2>Turmas arquivadas</h2><p class="section-eyebrow" style="margin:2px 0 0;">Confirme que é você para abrir.</p></div>
          ${fechar}
        </div>
        <div class="aluno-modal-section">
          <p class="section-eyebrow" style="margin:0 0 8px;">Conta: <strong>${escapeHtml(auth.currentUser?.email || "")}</strong></p>
          <label class="teacher-label" for="arq-senha">Senha</label>
          <input id="arq-senha" type="password" class="teacher-text-input" autocomplete="current-password" placeholder="Digite a sua senha" />
          ${state.arqErro ? `<p class="teacher-error">${escapeHtml(state.arqErro)}</p>` : ""}
          <button type="button" class="teacher-primary-btn" style="margin-top:10px;" data-action="arq-liberar" ${state.arqValidando ? "disabled" : ""}>${state.arqValidando ? "Confirmando…" : "Abrir arquivadas"}</button>
        </div>
      </div>
    </div>`;
  }
  const lista = [...(state.instTurmasArquivadas || [])].sort((a, b) => String(b.arquivadaEm || "").localeCompare(String(a.arquivadaEm || "")));
  const dt = v => v ? formatarDataBr(String(v).slice(0, 10)) : "—";
  const linhas = lista.map(t => {
    const ver = state.arqVerId === t.id;
    const trab = state.arqTrabalhandoId === t.id;
    const confirma = state.arqConfirmaExcluirId === t.id;
    const prof = (state.gestaoProfessores || []).find(p => p.id === t.professorId)?.nome || "—";
    const alunos = [...(t.alunos || [])].sort((a, b) => String(a).localeCompare(String(b), "pt-BR"));
    const detalhe = ver ? `
      <div style="padding:4px 0 12px;font-size:13.5px;color:var(--slate);">
        <div>Professor(a): <strong style="color:var(--ink);">${escapeHtml(prof)}</strong></div>
        <div>${escapeHtml(t.horario || "Sem horário")}${t.sala ? ` · Sala ${escapeHtml(t.sala)}` : ""}</div>
        <div>Inativa desde: ${dt(t.inativadaEm || t.desativadaEm)} · Arquivada em: ${dt(t.arquivadaEm)}</div>
        <div style="margin-top:6px;">${alunos.length ? `Alunos (${alunos.length}): ${alunos.map(escapeHtml).join(", ")}` : "Sem alunos vinculados."}</div>
      </div>` : "";
    const acoes = confirma
      ? `<p class="section-eyebrow" style="margin:0 0 8px;">Excluir de vez apaga a turma e as remarcações dela, sem volta. As presenças e notas de cada aluno continuam no histórico dele.</p>
         <button type="button" class="attendance-btn hor-perigo" data-action="arq-excluir" data-id="${escapeHtml(t.id)}" ${trab ? "disabled" : ""}>${trab ? "Excluindo…" : "Confirmar exclusão"}</button>
         <button type="button" class="attendance-btn" data-action="arq-cancelar-excluir" ${trab ? "disabled" : ""}>Cancelar</button>`
      : `<button type="button" class="attendance-btn" data-action="arq-ver" data-id="${escapeHtml(t.id)}">${ver ? "Ocultar dados" : "Ver dados"}</button>
         <button type="button" class="attendance-btn" data-action="arq-desarquivar" data-id="${escapeHtml(t.id)}" ${trab ? "disabled" : ""}>${trab ? "…" : "Desarquivar"}</button>
         <button type="button" class="attendance-btn" data-action="arq-excluir" data-id="${escapeHtml(t.id)}" ${trab ? "disabled" : ""}>${ICONS.trash} Excluir de vez</button>`;
    return `
      <div class="row" style="display:block;">
        <div style="font-size:14.5px;color:var(--ink);font-weight:600;">${escapeHtml(t.nome)}</div>
        <div style="font-size:12px;color:var(--slate);margin:2px 0 8px;">${escapeHtml(t.disciplina || "")}${t.disciplina ? " · " : ""}${escapeHtml(ARQ_MOTIVOS[t.arquivadaMotivo] || "Arquivada")} · ${dt(t.arquivadaEm)}</div>
        ${detalhe}
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">${acoes}</div>
      </div>`;
  }).join("");
  return `
  <div class="aluno-modal-backdrop" data-action="fechar-arquivadas">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Turmas arquivadas" data-action="noop">
      <div class="aluno-modal-head">
        <div><h2>Turmas arquivadas</h2><p class="section-eyebrow" style="margin:2px 0 0;">Turmas com histórico que ficaram 30 dias inativas ou sem alunos.</p></div>
        ${fechar}
      </div>
      <div class="aluno-modal-section">
        ${state.arqErro ? `<p class="teacher-error">${escapeHtml(state.arqErro)}</p>` : ""}
        ${linhas ? `<div class="card flush">${linhas}</div>` : `<div class="teacher-empty-state"><strong>Nenhuma turma arquivada.</strong><span>Quando uma turma com histórico ficar 30 dias inativa ou sem alunos, ela aparece aqui.</span></div>`}
      </div>
    </div>
  </div>`;
}

/* Bloco "Professor da turma" no detalhe da turma: quem é hoje, desde
   quando, quem já foi (historicoProfessores) e o botão de transferir. */
function professorDaTurmaSecaoHtml(turma){
  const nomeDe = (id, reserva) => (state.gestaoProfessores || []).find(p => p.id === id)?.nome || reserva || "não identificado";
  const atual = turma.professorId ? nomeDe(turma.professorId) : "Sem professor";
  const hist = (Array.isArray(turma.historicoProfessores) ? [...turma.historicoProfessores] : [])
    .sort((a, b) => String(b.ate || "").localeCompare(String(a.ate || "")));
  const histHtml = hist.length ? `<ul style="margin:8px 0 0;padding-left:18px;font-size:12.5px;color:var(--slate);">${hist.map(h =>
    `<li>${escapeHtml(nomeDe(h.professorId, h.professorNome))} até ${escapeHtml(formatarDataBr(h.ate))}${h.chamadasLevadas === "todas" ? " · histórico de chamadas passado adiante" : ""}</li>`).join("")}</ul>` : "";
  return `
      <div class="aluno-modal-section">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <h3 class="teacher-label" style="margin:0;">Professor da turma</h3>
            <p style="margin:2px 0 0;font-size:14px;color:var(--ink);">${escapeHtml(atual)}${turma.professorDesde ? ` <span style="color:var(--slate);font-size:12.5px;">· responde pelas chamadas desde ${escapeHtml(formatarDataBr(turma.professorDesde))}</span>` : ""}</p>
          </div>
          <button type="button" class="attendance-btn" data-action="transf-abrir" data-id="${escapeHtml(turma.id)}" data-origem="${escapeHtml(turma.professorId || "")}">Transferir para outro professor</button>
        </div>
        ${histHtml}
      </div>`;
}

/* Modal de detalhe de uma turma (aberto ao tocar no card na aba
   "Turmas") — mostra os dados da turma e a lista de alunos vinculados. */
function turmaDetalheModal(){
  if(!state.turmaDetalheId) return "";
  const turma = (state.instTurmas || []).find(t => t.id === state.turmaDetalheId);
  if(!turma) return "";

  const alunos = turma.alunos || [];
  const listaAlunosHtml = alunos.length
    ? `<div class="card flush">${alunos.map(nome => `
        <div class="row">
          <span style="font-size:14.5px;color:var(--ink);font-weight:500;">${escapeHtml(nome)}</span>
        </div>`).join("")}</div>`
    : `<div class="teacher-empty-state"><strong>Nenhum aluno vinculado ainda.</strong><span>Abra a ficha do aluno (aba "Alunos") e use "Adicionar à turma".</span></div>`;
  const aulasAvulsas = horarios.aulasAvulsasDaTurma(turma.id);
  const aulasAvulsasHtml = aulasAvulsas.length
    ? `<div class="card flush">${aulasAvulsas.map(a => {
        const exp = a.tipoAula === "experimental";
        return `<div class="row hor-turma-avulsa">
          <span class="hor-turma-avulsa-txt"><span class="hor-badge ${exp ? "exp" : "repo"}">${exp ? ICONS.experimental : ICONS.repor}${escapeHtml(horarios.descreverAvulsa(a))}</span> ${escapeHtml((a.data || "").split("-").reverse().join("/"))} · ${escapeHtml(a.inicio || "")}${a.fim ? `–${escapeHtml(a.fim)}` : ""}</span>
          <span style="display:flex;gap:6px;"><button type="button" class="attendance-btn" data-action="hor-editar-avulsa" data-id="${escapeHtml(a.id)}">${ICONS.pencil} Editar</button><button type="button" class="attendance-btn" data-action="hor-excluir-avulsa" data-id="${escapeHtml(a.id)}">${ICONS.trash} Excluir</button></span>
        </div>`;
      }).join("")}</div>`
    : `<p class="section-eyebrow">Nenhuma reposição ou aula experimental marcada para esta turma.</p>`;

  return `
  <div class="aluno-modal-backdrop" data-action="fechar-turma-detalhe-modal">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Detalhes da turma" data-action="noop">
      <div class="aluno-modal-head">
        <div>
          <h2>${escapeHtml(turma.nome)}</h2>
          <p class="section-eyebrow" style="margin:2px 0 0;">${escapeHtml(tituloDoCurso(state.data.escolas?.[state.escolaSelecionadaId]?.catalogo, turma.disciplina || ""))}${turma.disciplina && turma.horario ? " · " : ""}${escapeHtml(turma.horario || "")}${turma.sala ? ` · Sala ${escapeHtml(turma.sala)}` : ""}</p>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <button type="button" class="attendance-btn" style="display:flex;align-items:center;gap:8px;padding:6px 9px;" data-action="hor-toggle-turma-ativa" data-t="${escapeHtml(turma.id)}" aria-label="${turma.ativa === false || turma.desativada ? "Reativar" : "Desativar"} turma ${escapeHtml(turma.nome)}" aria-pressed="${turma.ativa !== false && !turma.desativada}" ${state.instTurmaAtivandoId===turma.id?"disabled":""}>
            <span aria-hidden="true" style="display:inline-flex;align-items:center;width:40px;height:24px;padding:3px;border-radius:99px;background:${turma.ativa === false || turma.desativada ? "#8B929B" : "#3E7A57"};transition:background .15s;"><span style="display:block;width:18px;height:18px;border-radius:50%;background:#fff;transform:translateX(${turma.ativa === false || turma.desativada ? "0" : "16px"});transition:transform .15s;"></span></span>
            <span>${turma.ativa === false || turma.desativada ? "Inativa" : "Ativa"}</span>
          </button>
          <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="fechar-turma-detalhe-modal" aria-label="Fechar">${ICONS.close}</button>
        </div>
      </div>
      ${turma.descricao ? `<div class="aluno-modal-section"><p style="margin:0;font-size:13.5px;color:var(--slate);white-space:pre-wrap;">${escapeHtml(turma.descricao)}</p></div>` : ""}
      ${professorDaTurmaSecaoHtml(turma)}
      <div class="aluno-modal-section">
        <h3 class="teacher-label">${alunos.length} aluno${alunos.length===1?"":"s"}</h3>
        ${listaAlunosHtml}
      </div>
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Excluir turma</h3>
        ${state.instTurmaStatusErro ? `<p class="teacher-error">${escapeHtml(state.instTurmaStatusErro)}</p>` : ""}
        ${state.instTurmaExcluirConfirmId === turma.id
          ? `<p class="section-eyebrow" style="margin:0 0 8px;">Excluir apaga a turma e o vínculo com o professor, sem volta. Se só quer tirar da agenda, use Desativar.</p>
             <div style="display:flex;gap:8px;flex-wrap:wrap;">
               <button type="button" class="attendance-btn hor-perigo" data-action="inst-excluir-turma" data-id="${escapeHtml(turma.id)}" ${state.instTurmaExcluindoId === turma.id ? "disabled" : ""}>${state.instTurmaExcluindoId === turma.id ? "Excluindo…" : "Confirmar exclusão"}</button>
               <button type="button" class="attendance-btn" data-action="inst-cancelar-excluir-turma" ${state.instTurmaExcluindoId === turma.id ? "disabled" : ""}>Cancelar</button>
             </div>`
          : `<button type="button" class="attendance-btn" data-action="inst-excluir-turma" data-id="${escapeHtml(turma.id)}">${ICONS.trash} Excluir turma</button>`}
      </div>
      <div class="aluno-modal-section">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;"><h3 class="teacher-label" style="margin:0;">Reposições e aulas experimentais</h3><span style="display:flex;gap:6px;flex-wrap:wrap;"><button type="button" class="attendance-btn hor-btn-repo" data-action="hor-nova-reposicao" data-t="${escapeHtml(turma.id)}">${ICONS.repor} Reposição</button><button type="button" class="attendance-btn hor-btn-exp" data-action="hor-nova-experimental" data-t="${escapeHtml(turma.id)}">${ICONS.experimental} Experimental</button></span></div>
        <div style="margin-top:8px;">${aulasAvulsasHtml}</div>
      </div>
    </div>
  </div>`;
}

/* Sub-aba "Estatísticas": indicadores de frequência da unidade — antes
   vivia junto com a lista de turmas, agora fica separada pra não misturar
   "cadastro/gestão de turmas" com "acompanhamento de faltas". */
/* ------------------------------------------------------------------
   Estatísticas — visão geral da escola (alunos e contratos).
   Tudo é calculado na hora em cima de state.instAlunos.
   ------------------------------------------------------------------ */
const EST_PERIODOS = [
  { key: "mes", label: "Este mês" },
  { key: "30", label: "30 dias" },
  { key: "90", label: "90 dias" },
  { key: "ano", label: "Este ano" },
];

function estInicioDoPeriodo(p){
  const hoje = new Date();
  const fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if(p === "30" || p === "90") return fmt(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - Number(p)));
  if(p === "ano") return `${hoje.getFullYear()}-01-01`;
  return `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-01`;
}

function estCard(rotulo, valor, sub, cor){
  return `
    <div class="card">
      <div style="font-size:13px;color:var(--slate);margin-bottom:6px;">${escapeHtml(rotulo)}</div>
      <div style="font-family:var(--font-display);font-size:28px;color:${cor || "var(--ink)"};">${escapeHtml(String(valor))}</div>
      ${sub ? `<div style="font-size:12.5px;color:var(--slate);margin-top:6px;">${escapeHtml(sub)}</div>` : ""}
    </div>`;
}

function estatisticasVisaoGeralHtml(school){
  if(state.instAlunosCarregando && state.instAlunos === null){
    return `<h2 class="section-title">Visão geral</h2><div style="padding:20px;font-size:14px;color:var(--slate);">Carregando dados dos alunos…</div>`;
  }
  if(state.instAlunosErro){
    return `<h2 class="section-title">Visão geral</h2><div style="padding:20px;font-size:14px;color:var(--red);">${escapeHtml(state.instAlunosErro)}</div>`;
  }

  const alunos = state.instAlunos || [];
  const inicio = estInicioDoPeriodo(state.estPeriodo);
  const periodoLabel = (EST_PERIODOS.find(p => p.key === state.estPeriodo) || EST_PERIODOS[0]).label.toLowerCase();

  const ativos = alunos.filter(a => a.situacao === "ativo");
  const inativos = alunos.filter(a => a.situacao === "inativo");
  const cancelados = alunos.filter(a => a.situacao === "cancelado");
  const novos = alunos.filter(a => a.matriculadoEm && a.matriculadoEm >= inicio);
  const cancelamentos = cancelados.filter(a => a.situacaoEm && a.situacaoEm >= inicio);
  const inativados = inativos.filter(a => a.situacaoEm && a.situacaoEm >= inicio);
  const semMatricula = alunos.filter(a => !a.matriculadoEm).length;
  const saldo = novos.length - cancelamentos.length;

  // contratos: considera todo mundo que não cancelou
  const comContrato = alunos.filter(a => a.situacao !== "cancelado");
  const assinados = comContrato.filter(a => a.contratoStatus === "assinado");
  const pendentes = comContrato.filter(a => a.contratoStatus === "pendente");
  const semContrato = comContrato.filter(a => !a.contratoStatus);
  const pctAssinado = comContrato.length ? Math.round((assinados.length / comContrato.length) * 100) : null;
  const pendentesOrdenados = pendentes.slice().sort((a, b) => diasDesde(b.contratoEnviadoEm) - diasDesde(a.contratoEnviadoEm));
  const pendentes7 = pendentes.filter(a => a.contratoEnviadoEm && diasDesde(a.contratoEnviadoEm) > 7).length;

  const pendentesHtml = pendentesOrdenados.slice(0, 10).map(a => {
    const d = diasDesde(a.contratoEnviadoEm);
    const txt = d === Infinity ? "ainda não enviado" : (d === 0 ? "enviado hoje" : `enviado há ${d} dia(s)`);
    return `
    <div class="row">
      <div>
        <div style="font-size:14.5px;font-weight:600;color:var(--ink);">${escapeHtml(a.nome)}</div>
        <div style="font-size:12.5px;color:var(--slate);">${escapeHtml(a.turma || "Sem turma")}</div>
      </div>
      <span class="pill ${d !== Infinity && d > 7 ? "pill-red" : "pill-gold"}">${ICONS.clock} ${escapeHtml(txt)}</span>
    </div>`;
  }).join("") + (pendentesOrdenados.length > 10
    ? `<div style="padding:10px 14px;font-size:12.5px;color:var(--slate);">+ ${pendentesOrdenados.length - 10} outros na aba Contratos.</div>` : "")
    || `<div style="padding:20px;font-size:14px;color:var(--slate);">Nenhum contrato aguardando assinatura.</div>`;

  const saidas = [...cancelamentos, ...inativados].sort((a, b) => (b.situacaoEm || "").localeCompare(a.situacaoEm || ""));
  const saidasHtml = saidas.map(a => `
    <div class="row">
      <div>
        <div style="font-size:14.5px;font-weight:600;color:var(--ink);">${escapeHtml(a.nome)}</div>
        <div style="font-size:12.5px;color:var(--slate);">${escapeHtml(a.turma || "Sem turma")} · ${escapeHtml(formatarDataBr(a.situacaoEm))}${a.motivoSaida ? ` · ${escapeHtml(a.motivoSaida)}` : ""}</div>
      </div>
      <span class="pill ${a.situacao === "cancelado" ? "pill-red" : "pill-gold"}">${a.situacao === "cancelado" ? "Cancelado" : "Inativo"}</span>
    </div>`).join("") || `<div style="padding:20px;font-size:14px;color:var(--slate);">Nenhuma saída registrada neste período.</div>`;

  // alunos ativos por turma/curso
  const porTurma = new Map();
  ativos.forEach(a => { const k = a.turma || "Sem turma"; porTurma.set(k, (porTurma.get(k) || 0) + 1); });
  const turmasOrd = Array.from(porTurma.entries()).sort((a, b) => b[1] - a[1]);
  const maxTurma = Math.max(1, ...turmasOrd.map(t => t[1]));
  const turmasHtml = turmasOrd.map(([nome, qtd]) => `
    <div class="row" style="flex-direction:column;align-items:stretch;gap:6px;">
      <div style="display:flex;justify-content:space-between;font-size:14px;color:var(--ink);"><span>${escapeHtml(nome)}</span><span style="font-weight:600;">${qtd}</span></div>
      <div class="progress-track"><div class="progress-fill" style="width:${Math.round((qtd / maxTurma) * 100)}%;background:linear-gradient(90deg, var(--gold), var(--gold-light));"></div></div>
    </div>`).join("") || `<div style="padding:20px;font-size:14px;color:var(--slate);">Nenhum aluno ativo ainda.</div>`;

  const mesAtual = String(new Date().getMonth() + 1).padStart(2, "0");
  const aniversariantes = ativos.filter(a => /^\d{4}-\d{2}-\d{2}$/.test(a.nascimento || "") && a.nascimento.slice(5, 7) === mesAtual).length;

  const periodoBar = `<div class="subtab-bar">${EST_PERIODOS.map(p => `
    <button type="button" class="subtab-btn ${state.estPeriodo === p.key ? "active" : ""}" data-action="set-est-periodo" data-key="${p.key}"><span>${p.label}</span></button>`).join("")}</div>`;

  return `
    <div class="stats-overview">
      <header class="stats-overview-head"><div><span class="screen-kicker">Visão geral</span><h3>Indicadores da unidade</h3>
        <p>${escapeHtml(school.nome)} · período: ${escapeHtml(periodoLabel)} (a partir de ${escapeHtml(formatarDataBr(inicio))})</p></div>
        ${periodoBar}
      </header>
      <section class="stats-section"><div class="stats-section-head"><div><span class="screen-kicker">Matrículas</span><h3>Alunos</h3></div></div>
      <div class="grid-cards">
      ${estCard("Alunos ativos", ativos.length, `${alunos.length} cadastrados no total`)}
      ${estCard("Alunos inativos", inativos.length, inativados.length ? `${inativados.length} ficaram inativos no período` : "Pausaram ou trancaram")}
      ${estCard("Alunos novos", novos.length, `Matriculados no período`, "var(--green, #2f6b4f)")}
      ${estCard("Cancelamentos", cancelamentos.length, `${cancelados.length} cancelados no total`, cancelamentos.length ? "var(--red)" : "")}
      ${estCard("Saldo do período", (saldo > 0 ? "+" : "") + saldo, "Novos menos cancelamentos", saldo < 0 ? "var(--red)" : "")}
      ${estCard("Aniversariantes do mês", aniversariantes, "Entre os alunos ativos")}
      </div>
      ${semMatricula ? `<p class="section-eyebrow stats-footnote">${semMatricula} aluno(s) sem data de matrícula não entram em "alunos novos". Preencha em Alunos → ficha → Situação na escola.</p>` : ""}</section>

      <section class="stats-section"><div class="stats-section-head"><div><span class="screen-kicker">Documentação</span><h3>Contratos</h3></div></div>
      <div class="grid-cards">
      ${estCard("Assinados", assinados.length, pctAssinado === null ? "" : `${pctAssinado}% dos alunos (sem contar cancelados)`, "var(--green, #2f6b4f)")}
      ${estCard("Pendentes de assinatura", pendentes.length, pendentes7 ? `${pendentes7} há mais de 7 dias` : "Nenhum atrasado", pendentes7 ? "var(--red)" : "")}
      ${estCard("Sem contrato registrado", semContrato.length, "Alunos sem status de contrato")}
      </div>
      <div class="stats-subsection"><h4>Aguardando assinatura</h4><div class="card flush">${pendentesHtml}</div></div></section>

      <section class="stats-section"><div class="stats-section-head"><div><span class="screen-kicker">Movimentação</span><h3>Entradas e saídas</h3></div><span class="stats-note">Cancelamentos e alunos que ficaram inativos no período</span></div>
      <div class="card flush">${saidasHtml}</div></section>

      <section class="stats-section"><div class="stats-section-head"><div><span class="screen-kicker">Distribuição</span><h3>Alunos ativos por turma</h3></div></div>
      <div class="card flush">${turmasHtml}</div></section>
    </div>
  `;
}

function estatisticasView(school){
  const faltantes = school.faltantes.map(a => `
    <div class="row">
      <div>
        <div style="font-size:14.5px;font-weight:600;color:var(--ink);">${escapeHtml(a.nome)}</div>
        <div style="font-size:12.5px;color:var(--slate);">${escapeHtml(a.turma)} · última falta em ${escapeHtml(a.ultima)}</div>
      </div>
      <span class="pill pill-red">${a.faltasMes} faltas</span>
    </div>`).join("") || `<div style="padding:20px;font-size:14px;color:var(--slate);">Sem destaques de falta.</div>`;

  let turmasHtml;
  if(state.instTurmasCarregando || state.instFrequenciaCarregando){
    turmasHtml = `<div style="padding:20px;font-size:14px;color:var(--slate);">Carregando frequência das turmas…</div>`;
  } else if(state.instTurmasErro || state.instFrequenciaErro){
    turmasHtml = `<div style="padding:20px;font-size:14px;color:var(--red);">${escapeHtml(state.instTurmasErro || state.instFrequenciaErro)}</div>`;
  } else {
    const turmas = state.instTurmas || [];
    const frequencias = state.instFrequencia || {};
    // Turma com frequência calculada vem primeiro, da maior pra menor;
    // quem ainda não tem nenhuma chamada registrada fica por último.
    const turmasOrdenadas = [...turmas].sort((a, b) => {
      const fa = frequencias[a.id]?.frequencia;
      const fb = frequencias[b.id]?.frequencia;
      if(fa == null && fb == null) return 0;
      if(fa == null) return 1;
      if(fb == null) return -1;
      return fb - fa;
    });
    turmasHtml = turmasOrdenadas.map((t, i) => {
      const f = frequencias[t.id];
      const destaque = i === 0 && f && f.frequencia != null;
      const frequenciaHtml = (f && f.frequencia != null)
        ? `<div style="margin-top:12px;">
            <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--slate);margin-bottom:4px;">
              <span>Frequência geral</span><span style="font-weight:600;color:var(--ink);">${f.frequencia}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${f.frequencia}%; background:${f.frequencia<75?'#C4544A':'linear-gradient(90deg, var(--gold), var(--gold-light))'};"></div>
            </div>
          </div>`
        : `<p style="font-size:12.5px;color:var(--slate);margin-top:12px;">Ainda sem chamada registrada.</p>`;
      const presencaHojeHtml = (f && f.temRegistroHoje)
        ? `<span class="pill ${f.presentesHoje === f.totalHoje ? 'pill-green' : (f.totalHoje - f.presentesHoje > 3 ? 'pill-red' : 'pill-gold')}">${f.presentesHoje}/${f.totalHoje} presentes hoje</span>`
        : `<span class="pill" style="background:rgba(18,32,50,.06);color:var(--slate);">Sem chamada hoje</span>`;
      return `
      <div class="card${destaque ? " turma-destaque-card" : ""}" style="${destaque ? "" : ""}">
        ${destaque ? `<div class="turma-destaque-badge">${ICONS.trendUp} Maior frequência</div>` : ""}
        <div class="stats-turma-head">
          <div class="stats-turma-info">
            <div class="stats-turma-nome">${escapeHtml(t.nome)}</div>
            ${t.disciplina ? `<div class="stats-turma-disciplina">${escapeHtml(t.disciplina)}</div>` : ""}
          </div>
          <div class="stats-turma-status">${presencaHojeHtml}</div>
        </div>
        ${frequenciaHtml}
      </div>`;
    }).join("") || `<div class="turmas-empty-state"><strong>Nenhuma turma cadastrada ainda.</strong><span>Crie turmas na aba "Turmas" pra acompanhar a frequência delas aqui.</span></div>`;
  }

  return `
    <div class="screen-layout screen-layout-estatisticas">
      <header class="screen-intro"><div><span class="screen-kicker">Acompanhamento da unidade</span><h2 class="section-title">Estatísticas</h2>
      <p class="section-eyebrow">Indicadores de matrícula, presença e atividade de ${escapeHtml(school.nome)}.</p></div></header>
      ${estatisticasVisaoGeralHtml(school)}
      <section class="stats-section"><div class="stats-section-head"><div><span class="screen-kicker">Hoje</span><h3>Frequência por turma</h3></div><span class="stats-date">${escapeHtml(dataDeHojeExtenso())}</span></div>
      <div class="grid-cards turma-cards-grid">${turmasHtml}</div></section>
      <section class="stats-section stats-absenteismo"><div class="stats-section-head"><div><span class="screen-kicker">Últimos 30 dias</span><h3>Alunos com mais faltas</h3></div><span class="stats-note">Acompanhamento recomendado</span></div>
      <div class="card flush">${faltantes}</div></section>
    </div>`;
}

/* Todas as cobranças de todos os alunos da unidade, já com o aluno dono
   anexado — pra consultar boletos e dar baixa direto na aba Financeiro, sem
   abrir a ficha. Ordenadas pelo vencimento, da mais recente pra mais antiga. */
function todasCobrancas(alunos){
  const lista = [];
  alunos.forEach(aluno => {
    (aluno.financeiro?.mensalidades || []).forEach(m => lista.push({ aluno, mensalidade: m }));
  });
  return lista.sort((a, b) => (b.mensalidade.vencimento || "").localeCompare(a.mensalidade.vencimento || ""));
}

function financeiroInstituicaoView(school){
  const cabecalho = `<header class="screen-intro"><div><span class="screen-kicker">Cobranças da unidade</span><h2 class="section-title">Financeiro</h2>
    <p class="section-eyebrow">Consulte pagamentos, lance cobranças avulsas e prepare carnês em um só lugar.</p></div></header>`;
  if(state.instAlunosCarregando && state.instAlunos === null){
    return `<div class="screen-layout screen-layout-financeiro">${cabecalho}<div class="financeiro-estado">Carregando financeiro…</div></div>`;
  }
  if(state.instAlunosErro){
    return `<div class="screen-layout screen-layout-financeiro">${cabecalho}<div class="financeiro-estado financeiro-estado-erro">${escapeHtml(state.instAlunosErro)}</div></div>`;
  }

  const subTabs = [
    { key: "consultar", label: "Consultar boletos", icon: ICONS.wallet },
    { key: "lancar", label: "Cobrança avulsa", icon: ICONS.fileText },
    { key: "carne", label: "Carnê", icon: ICONS.upload },
  ];
  const subNav = `<div class="subtab-bar financeiro-subtabs">${subTabs.map(t => `
    <button type="button" class="subtab-btn ${state.finSubTab === t.key ? "active" : ""}" data-action="set-fin-subtab" data-key="${t.key}">
      ${t.icon}<span>${t.label}</span>
    </button>`).join("")}</div>`;

  const corpo = state.finSubTab === "lancar"
    ? financeiroLancarCobrancaView()
    : (state.finSubTab === "carne" ? financeiroCarneView() : financeiroConsultarView());

  return `
    <div class="screen-layout screen-layout-financeiro">
      ${cabecalho}
      <div class="financeiro-workspace">${subNav}<div class="financeiro-corpo">${corpo}</div></div>
      ${state.instituicaoMensagem ? `<p class="teacher-success institution-success">${escapeHtml(state.instituicaoMensagem)}</p>` : ""}
    </div>`;
}

/* Busca de aluno (Financeiro > Lançar cobrança). Sem escolha feita: campo de
   busca + lista filtrada. Com aluno escolhido: mostra o nome e "Trocar". */
function semAcento(t){
  return String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function financeiroResultadosBuscaHtml(){
  const termo = semAcento(state.finCobrancaBusca).trim();
  if(!termo){
    return `<div style="padding:12px;font-size:13px;color:var(--slate);">Digite o nome do aluno (ou da turma) para buscar.</div>`;
  }
  const achados = (state.instAlunos || [])
    .filter(a => semAcento(a.nome).includes(termo) || semAcento(a.turma).includes(termo))
    .sort((a, b) => a.nome.localeCompare(b.nome));
  if(achados.length === 0){
    return `<div style="padding:12px;font-size:13px;color:var(--slate);">Nenhum aluno encontrado.</div>`;
  }
  return achados.slice(0, 30).map(a => `
    <button type="button" class="row aluno-row" data-action="escolher-fin-aluno" data-id="${escapeHtml(a.id)}">
      <span class="linha-com-foto-info">
        <span class="linha-nome">${escapeHtml(a.nome)}</span>
        ${a.turma ? `<span class="linha-sub">${escapeHtml(a.turma)}</span>` : ""}
      </span>
    </button>`).join("") + (achados.length > 30
      ? `<div style="padding:10px 12px;font-size:12.5px;color:var(--slate);">Mostrando 30 de ${achados.length}. Continue digitando para filtrar.</div>`
      : "");
}

/* Atualiza só a lista de resultados, sem re-renderizar a tela (senão o
   cursor sai do campo a cada letra digitada). */
function atualizarResultadosBuscaFin(){
  const el = document.getElementById("fin-cobranca-resultados");
  if(el) el.innerHTML = financeiroResultadosBuscaHtml();
}

function financeiroEscolhaAlunoHtml(){
  const escolhido = (state.instAlunos || []).find(a => a.id === state.finCobrancaAlunoId);
  if(escolhido){
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 12px;border:1px solid var(--line, #e5e0d3);border-radius:10px;margin-bottom:8px;">
        <div>
          <div style="font-size:14.5px;font-weight:600;color:var(--ink);">${escapeHtml(escolhido.nome)}</div>
          ${escolhido.turma ? `<div style="font-size:12.5px;color:var(--slate);">${escapeHtml(escolhido.turma)}</div>` : ""}
        </div>
        <button type="button" class="btn-secondary" style="margin:0;" data-action="trocar-fin-aluno">Trocar aluno</button>
      </div>`;
  }
  return `
    <input id="fin-cobranca-busca" type="search" class="teacher-text-input" style="margin:0 0 6px;" placeholder="Buscar aluno pelo nome ou turma…" autocomplete="off" value="${escapeHtml(state.finCobrancaBusca)}" />
    <div id="fin-cobranca-resultados" class="card flush" style="max-height:240px;overflow-y:auto;margin-bottom:8px;">${financeiroResultadosBuscaHtml()}</div>`;
}

/* Sub-aba "Lançar cobrança" dentro de Financeiro: mesmo lançamento da
   ficha do aluno, só que escolhendo o aluno por um <select>, pra não
   precisar abrir a ficha primeiro. A forma de pagamento aqui é a
   ESPERADA (decide se mostra o campo de Pix ou o de boleto); a forma
   como a cobrança foi de fato paga continua sendo registrada só na
   hora de "dar baixa". */
function financeiroLancarCobrancaView(){
  const forma = state.finCobrancaForma || "boleto";
  const camposForma = camposFormaPagamentoHtml("fin-cobranca", forma, {
    pix: state.finCobrancaPix,
    pixTipo: state.finCobrancaPixTipo,
    codigoBarras: state.finCobrancaCodigoBarras,
    boletoArquivo: state.finCobrancaBoletoArquivo,
    boletoLendo: state.finCobrancaBoletoLendo,
    boletoComPix: state.finCobrancaBoletoComPix,
    linkCartao: state.finCobrancaLinkCartao,
  });

  return `
    <p class="section-eyebrow">Lance aqui mesmo, sem abrir a ficha do aluno — ou pela ficha (aba "Alunos" → toque no aluno → "Financeiro"), como já era.</p>
    <div class="card" style="margin-top:10px;">
      <p class="teacher-label" style="margin-bottom:6px;">Nova cobrança</p>
      ${financeiroEscolhaAlunoHtml()}
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <input id="fin-cobranca-competencia" type="month" class="teacher-text-input" style="flex:1 1 140px;margin:0;" value="${escapeHtml(state.finCobrancaCompetencia)}" title="Mês de referência" />
        <input id="fin-cobranca-valor" type="number" min="0" step="0.01" class="teacher-text-input" style="flex:1 1 120px;margin:0;" placeholder="Valor (R$)" value="${escapeHtml(state.finCobrancaValor)}" />
        <input id="fin-cobranca-vencimento" type="date" class="teacher-text-input" style="flex:1 1 140px;margin:0;" value="${escapeHtml(state.finCobrancaVencimento)}" title="Vencimento" />
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:center;">
        <span style="font-size:12.5px;color:var(--slate);">Forma de pagamento</span>
        ${selectFormaPagamentoHtml("fin-cobranca-forma", forma)}
      </div>
      ${camposForma}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
        <button type="button" class="teacher-primary-btn" style="margin:0;" data-action="lancar-fin-cobranca" ${state.finCobrancaSalvando ? "disabled" : ""}>${state.finCobrancaSalvando ? "Salvando…" : "Lançar cobrança"}</button>
      </div>
      ${state.finCobrancaErro ? `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin-top:8px;">${escapeHtml(state.finCobrancaErro)}</p>` : ""}
      ${state.finCobrancaMensagem ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(state.finCobrancaMensagem)}</p>` : ""}
    </div>`;
}

function financeiroFiltrarCobrancas(){
  const termo = semAcento(state.finConsultaBusca).trim();
  return todasCobrancas(state.instAlunos || []).filter(({ aluno, mensalidade: m }) => {
    if(termo && !(semAcento(aluno.nome).includes(termo) || semAcento(aluno.turma).includes(termo) || semAcento(aluno.idAluno).includes(termo))) return false;
    return true;
  });
}

function financeiroListaConsultaHtml(){
  const lista = financeiroFiltrarCobrancas();
  const termo = semAcento(state.finConsultaBusca).trim();

  // Alunos que batem com a busca (até 5), cada um com atalho pra lançar cobrança
  let alunosHtml = "";
  if(termo){
    const achados = (state.instAlunos || [])
      .filter(a => semAcento(a.nome).includes(termo) || semAcento(a.turma).includes(termo) || semAcento(a.idAluno).includes(termo))
      .sort((a, b) => a.nome.localeCompare(b.nome));
    if(achados.length && achados.length <= 5){
      alunosHtml = `<div class="card flush" style="margin-top:10px;">${achados.map(a => `
        <div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div>
            <div style="font-size:14.5px;font-weight:600;color:var(--ink);">${escapeHtml(a.nome)}</div>
            <div style="font-size:12.5px;color:var(--slate);">${escapeHtml(a.turma || "")}${(a.financeiro?.mensalidades || []).length ? ` · ${(a.financeiro.mensalidades).length} cobrança(s)` : " · sem cobranças"}</div>
          </div>
          <button type="button" class="teacher-primary-btn" style="margin:0;" data-action="fin-lancar-para" data-id="${escapeHtml(a.id)}">Lançar cobrança</button>
        </div>`).join("")}</div>`;
    }
  }

  const resumo = `<p class="section-eyebrow" style="margin-top:10px;">${lista.length} cobrança(s)</p>`;

  const linhas = lista.map(({ aluno, mensalidade: m }) => `
      <div class="row" style="flex-direction:column;align-items:stretch;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <div style="font-size:14.5px;font-weight:600;color:var(--ink);">${escapeHtml(aluno.nome)} · ${escapeHtml(competenciaLabel(m.competencia))}</div>
          <button type="button" class="attendance-btn" data-action="fin-excluir-cobranca" data-aluno-id="${escapeHtml(aluno.id)}" data-mens-id="${escapeHtml(m.id)}" ${state.finStatusSalvandoId === m.id ? "disabled" : ""} aria-label="Excluir cobrança" title="Excluir cobrança">${ICONS.trash}</button>
        </div>
        <div style="font-size:12.5px;color:var(--slate);">${escapeHtml(formatarMoeda(m.valor))} · vence em ${escapeHtml(formatarDataBr(m.vencimento))} · ${escapeHtml(formaPagamentoLabel(m.formaPagamento))}${m.criadoEm ? ` · lançada em ${escapeHtml(formatarDataBr(m.criadoEm))}` : ""}</div>
        ${anexosMensalidadeHtml(m)}
      </div>`).join("") || `<div style="padding:20px;font-size:14px;color:var(--slate);">Nenhuma cobrança encontrada.</div>`;

  return `${alunosHtml}${resumo}<div class="card flush" style="margin-top:6px;">${linhas}</div>`;
}

/* Atualiza só a lista (sem re-renderizar a tela inteira), pro cursor não
   sair do campo de busca a cada letra. */
function atualizarListaConsultaFin(){
  const el = document.getElementById("fin-consulta-lista");
  if(el) el.innerHTML = financeiroListaConsultaHtml();
}

function financeiroConsultarView(){
  return `
    <p class="section-eyebrow">Busque o aluno (nome, turma ou IDALUNO) para ver as cobranças dele ou lançar uma nova.</p>
    <input id="fin-consulta-busca" type="search" class="teacher-text-input" style="margin:10px 0 0;" placeholder="Buscar aluno, turma ou IDALUNO…" autocomplete="off" value="${escapeHtml(state.finConsultaBusca)}" />
    <div id="fin-consulta-lista">${financeiroListaConsultaHtml()}</div>`;
}

function alunosView(school){
  const busca = state.alunosBusca.toLowerCase();
  const lista = state.instAlunos;

  let rows;
  let total;
  if(state.instAlunosCarregando){
    rows = `<div style="padding:20px;font-size:14px;color:var(--slate);">Carregando alunos…</div>`;
    total = school.alunos.length;
  } else if(state.instAlunosErro){
    rows = `<div style="padding:20px;font-size:14px;color:var(--red);">${escapeHtml(state.instAlunosErro)}</div>`;
    total = school.alunos.length;
  } else {
    const termoBusca = semAcento(state.alunosBusca).trim();
    const filtrados = (lista || []).filter(s => (!termoBusca
        || semAcento(s.nome).includes(termoBusca)
        || semAcento(s.turma).includes(termoBusca)
        || semAcento(s.idAluno).includes(termoBusca))
      && (state.alunosMostrarCancelados || s.situacao !== "cancelado"));
    rows = filtrados.map(s => `
      <button type="button" class="row aluno-row pessoa-row" data-action="abrir-aluno" data-id="${escapeHtml(s.id)}">
        ${avatarHtml(fotoDoAluno(s), iniciaisDoNome(s.nome))}
        <span class="pessoa-info">
          <span class="pessoa-nome">${escapeHtml(s.nome)}</span>
          <span class="pessoa-sub">${escapeHtml(s.turma || "Sem turma")}${s.situacao === "cancelado" ? " · Cancelado" : s.situacao === "inativo" ? " · Inativo" : ""}</span>
        </span>
        <span class="pessoa-meta">
          ${s.idAluno ? `<span class="id-aluno-tag">ID ${escapeHtml(s.idAluno)}</span>` : ""}
          <span class="pessoa-chevron">${ICONS.chevronRight}</span>
        </span>
      </button>`).join("") || `<div class="lista-vazia">Nenhum aluno encontrado.</div>`;
    total = (lista || []).filter(a => a.situacao !== "cancelado").length;
  }
  const qtdCancelados = (lista || []).filter(a => a.situacao === "cancelado").length;

  const comLoginRec = state.instAlunos ? alunosRecreacaoComLogin() : [];
  const avisoLoginRec = comLoginRec.length > 0 ? `
    <div class="card" style="padding:14px 16px;margin-bottom:12px;">
      <p class="section-eyebrow" style="margin:0 0 10px;">${comLoginRec.length} ${comLoginRec.length === 1 ? "aluno da Recreação ainda tem" : "alunos da Recreação ainda têm"} login próprio. Na Recreação quem acessa é o responsável.</p>
      ${state.removerLoginConfirmando ? `
        <p style="font-size:13.5px;margin:0 0 10px;color:var(--ink);">Remover o login de ${comLoginRec.length} ${comLoginRec.length === 1 ? "aluno" : "alunos"}? Os cadastros, turmas e históricos continuam; só o e-mail e a senha deixam de funcionar.</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button type="button" class="btn-danger" data-action="confirmar-remover-login-recreacao" ${state.removerLoginRodando ? "disabled" : ""}>${state.removerLoginRodando ? "Removendo…" : "Sim, remover os logins"}</button>
          <button type="button" class="btn-secondary" data-action="cancelar-remover-login-recreacao" ${state.removerLoginRodando ? "disabled" : ""}>Cancelar</button>
        </div>`
      : `<button type="button" class="btn-secondary" data-action="remover-login-recreacao">Remover login dos alunos da Recreação</button>`}
    </div>` : "";

  const semId = (lista || []).filter(a => !a.idAluno).length;
  const avisoSemId = semId > 0 ? `
    <div class="card" style="padding:14px 16px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
      <p class="section-eyebrow" style="margin:0;">${semId} ${semId === 1 ? "aluno ainda não tem" : "alunos ainda não têm"} IDALUNO.</p>
      <button type="button" class="btn-secondary" data-action="gerar-idaluno-pendentes" ${state.gerandoIdAluno ? "disabled" : ""}>${state.gerandoIdAluno ? "Gerando…" : "Gerar IDALUNO"}</button>
    </div>` : "";

  return `
    <h2 class="section-title">Alunos matriculados</h2>
    <p class="section-eyebrow">${escapeHtml(school.nome)} · toque em um aluno para ver a ficha completa</p>
    <div class="lista-toolbar">
      <div class="search-wrap">
        ${ICONS.search}
        <input class="search-input" id="alunos-busca" placeholder="Buscar por nome, turma ou ID" value="${escapeHtml(state.alunosBusca)}" />
      </div>
      <span class="lista-contador"><strong>${total}</strong> ${total === 1 ? "aluno ativo" : "alunos ativos"}</span>
      ${qtdCancelados ? `<button type="button" class="btn-secondary" data-action="alunos-toggle-cancelados">${state.alunosMostrarCancelados ? "Ocultar cancelados" : `Ver cancelados (${qtdCancelados})`}</button>` : ""}
    </div>
    <div class="card flush lista-pessoas">${rows}</div>
    ${state.instituicaoMensagem ? `<p class="teacher-success institution-success">${escapeHtml(state.instituicaoMensagem)}</p>` : ""}
    ${(avisoLoginRec || avisoSemId) ? `
    <details class="alunos-manutencao" ${(state.removerLoginConfirmando || state.removerLoginRodando || state.gerandoIdAluno) ? "open" : ""}>
      <summary>Manutenção de cadastros${(comLoginRec.length || semId) ? ` <span class="alunos-manutencao-qtd">${(comLoginRec.length ? 1 : 0) + (semId ? 1 : 0)}</span>` : ""}</summary>
      <p class="section-eyebrow" style="margin:8px 0 12px;">Ações em lote para vários alunos de uma vez. Ficam aqui embaixo de propósito, longe da lista.</p>
      ${avisoLoginRec}
      ${avisoSemId}
    </details>` : ""}`;
}

/* ------------------------------------------------------------------
   Aba "Aniversários".
   Lista quem faz aniversário no mês (e destaca quem faz hoje) a partir
   da data de nascimento guardada no cadastro do aluno — a mesma que o
   contrato preenche. Cada linha já vem com o botão do WhatsApp e a
   mensagem escrita: se o aluno tem número próprio, a mensagem vai pra
   ele; se não tem, vai pro responsável vinculado que tiver telefone. */
function destinoDoParabens(aluno){
  const doAluno = telefoneValido(aluno.contato);
  if(doAluno){
    return {
      tipo: "aluno",
      nome: aluno.nome,
      numero: doAluno,
      texto: textoAniversario("aluno", { nome: primeiroNome(aluno.nome), idade: aluno.idade }),
    };
  }
  const responsavel = (state.gestaoResponsaveis || [])
    .find(r => r.alunosIds.includes(aluno.id) && telefoneValido(r.contato));
  if(responsavel){
    return {
      tipo: "responsavel",
      nome: responsavel.nome,
      numero: telefoneValido(responsavel.contato),
      texto: textoAniversario("responsavel", { nome: primeiroNome(responsavel.nome), aluno: aluno.nome, idade: aluno.idade }),
    };
  }
  return null;
}


function aniversarioMsgModal(){
  if(!state.aniversarioMsgModalAberto || !state.aniversarioMsgRascunho) return "";
  const r = state.aniversarioMsgRascunho;
  const campos = TIPOS_MSG_ANIVERSARIO.map(t => `
    <div class="aluno-modal-section">
      <h3 class="teacher-label">${t.titulo}</h3>
      <textarea class="teacher-text-input ficha-textarea" style="min-height:120px;" maxlength="800" data-aniv-msg="${t.key}" ${state.aniversarioMsgSalvando ? "disabled" : ""}>${escapeHtml(r[t.key] || "")}</textarea>
      <p class="section-eyebrow" style="margin:4px 0 0;">${t.dica}</p>
    </div>`).join("");
  return `
  <div class="aluno-modal-backdrop" data-action="fechar-aniv-msg">
    <div class="aluno-modal" role="dialog" aria-modal="true" aria-label="Personalizar mensagem de aniversário" data-action="noop">
      <div class="aluno-modal-head">
        <div><h2>Mensagem de aniversário</h2><p class="section-eyebrow" style="margin:2px 0 0;">Vale para toda a equipe desta unidade. Use as variáveis entre chaves, como {nome}.</p></div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="fechar-aniv-msg" aria-label="Fechar">${ICONS.close}</button>
      </div>
      ${campos}
      <div class="aluno-modal-section">
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="teacher-primary-btn" style="margin-top:0;" data-action="salvar-aniv-msg" ${state.aniversarioMsgSalvando ? "disabled" : ""}>${state.aniversarioMsgSalvando ? "Salvando…" : "Salvar mensagens"}</button>
          <button type="button" class="attendance-btn" data-action="restaurar-aniv-msg" ${state.aniversarioMsgSalvando ? "disabled" : ""}>Restaurar padrão</button>
        </div>
        ${state.aniversarioMsgErro ? `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin-top:8px;">${escapeHtml(state.aniversarioMsgErro)}</p>` : ""}
      </div>
    </div>
  </div>`;
}

function aniversariosView(school){
  const hoje = new Date();
  const diaHoje = hoje.getDate();
  const mesHoje = hoje.getMonth() + 1;

  if(state.instAlunosCarregando || state.gestaoEquipeCarregando){
    return `
      <h2 class="section-title">Aniversários</h2>
      <div style="padding:20px;font-size:14px;color:var(--slate);">Carregando aniversariantes…</div>`;
  }

  const alunosTodos = state.instAlunos || [];
  const professoresTodos = (state.gestaoProfessores || []).map(p => ({ ...p, ehProfessor: true }));
  const todos = [...alunosTodos, ...professoresTodos];
  const comData = todos
    .filter(a => /^\d{4}-\d{2}-\d{2}$/.test(a.nascimento || ""))
    .map(a => {
      const [ano, mes, dia] = a.nascimento.split("-").map(Number);
      // idade que ele completa neste ano
      const idade = hoje.getFullYear() - ano;
      return { ...a, dia, mes, ano, idade, ehHoje: dia === diaHoje && mes === mesHoje };
    });
  const semData = alunosTodos.length - comData.filter(a => !a.ehProfessor).length;
  const profSemData = professoresTodos.length - comData.filter(a => a.ehProfessor).length;

  const filtrados = (state.aniversarioMes === "todos"
    ? comData
    : comData.filter(a => a.mes === Number(state.aniversarioMes))
  ).sort((a, b) => (a.mes - b.mes) || (a.dia - b.dia) || a.nome.localeCompare(b.nome));

  const aniversariantesHoje = comData.filter(a => a.ehHoje);

  const linhaProfessor = (a) => {
    const numero = telefoneValido(a.telefone);
    const texto = textoAniversario("professor", { nome: primeiroNome(a.nome), idade: a.idade });
    return `
      <div class="aniversario-row${a.ehHoje ? " is-hoje" : ""}">
        <div class="aniversario-data">
          <strong>${String(a.dia).padStart(2, "0")}</strong>
          <span>${MESES_CURTOS[a.mes - 1]}</span>
        </div>
        <div class="aniversario-info">
          <span class="aniversario-nome">${escapeHtml(a.nome)} <span class="pill pill-gold" style="font-size:11px;">Professor(a)</span>${a.ehHoje ? ` <span class="aniversario-hoje-tag">hoje</span>` : ""}</span>
          <span class="aniversario-sub">${escapeHtml((a.disciplinas || []).join(", ") || "Professor(a)")} · faz ${a.idade} anos · ${numero ? "WhatsApp do professor" : "Sem WhatsApp na ficha"}</span>
        </div>
        ${numero ? `<button type="button" class="aniversario-btn" data-action="enviar-parabens" data-tipo="professor" data-numero="${escapeHtml(numero)}" data-nome="${escapeHtml(primeiroNome(a.nome))}" data-texto="${escapeHtml(texto)}">${ICONS.megaphone} Enviar parabéns</button>` : ""}
      </div>`;
  };

  const linha = (a) => {
    if(a.ehProfessor) return linhaProfessor(a);
    const destino = destinoDoParabens(a);
    const rotuloDestino = destino
      ? (destino.tipo === "aluno"
          ? "WhatsApp do aluno"
          : `Responsável: ${escapeHtml(destino.nome)}`)
      : "Sem WhatsApp cadastrado";
    const botao = destino
      ? `<button type="button" class="aniversario-btn" data-action="enviar-parabens" data-tipo="aluno" data-numero="${escapeHtml(destino.numero)}" data-nome="${escapeHtml(primeiroNome(a.nome))}" data-texto="${escapeHtml(destino.texto)}">${ICONS.megaphone} Enviar parabéns</button>`
      : `<button type="button" class="btn-secondary" data-action="abrir-aluno" data-id="${escapeHtml(a.id)}">Cadastrar contato</button>`;
    return `
      <div class="aniversario-row${a.ehHoje ? " is-hoje" : ""}">
        <div class="aniversario-data">
          <strong>${String(a.dia).padStart(2, "0")}</strong>
          <span>${MESES_CURTOS[a.mes - 1]}</span>
        </div>
        <div class="aniversario-info">
          <span class="aniversario-nome">${escapeHtml(a.nome)}${a.ehHoje ? ` <span class="aniversario-hoje-tag">hoje</span>` : ""}</span>
          <span class="aniversario-sub">${escapeHtml(a.turma || "—")} · faz ${a.idade} anos · ${rotuloDestino}</span>
        </div>
        ${botao}
      </div>`;
  };

  const opcoesMes = MESES_LONGOS.map((nome, i) => `
    <option value="${i + 1}" ${state.aniversarioMes === String(i + 1) ? "selected" : ""}>${nome}</option>`).join("")
    + `<option value="todos" ${state.aniversarioMes === "todos" ? "selected" : ""}>Todos os meses</option>`;

  const blocoHoje = aniversariantesHoje.length ? `
    <div class="aniversario-hoje-card">
      <h3>${ICONS.cake} ${aniversariantesHoje.length === 1 ? "Aniversariante de hoje" : "Aniversariantes de hoje"}</h3>
      ${aniversariantesHoje.map(linha).join("")}
    </div>` : "";

  const lista = filtrados.length
    ? filtrados.map(linha).join("")
    : `<div style="padding:20px;font-size:14px;color:var(--slate);">Nenhum aniversariante ${state.aniversarioMes === "todos" ? "com data cadastrada" : `em ${MESES_LONGOS[Number(state.aniversarioMes) - 1].toLowerCase()}`}.</div>`;

  return `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
      <h2 class="section-title" style="margin-bottom:0;">Aniversários</h2>
      <button type="button" class="attendance-btn" data-action="abrir-aniv-msg">${ICONS.pencil} Personalizar mensagem</button>
    </div>
    ${state.aniversarioAviso ? `<p class="teacher-success institution-success" style="margin-top:10px;">${escapeHtml(state.aniversarioAviso)}</p>` : ""}
    <p class="section-eyebrow">Alunos e professores de ${escapeHtml(school.nome)} por data de nascimento. A mensagem já vai escrita: se o aluno tem WhatsApp, vai pra ele; se não tem, vai pro responsável vinculado. Professores entram quando preenchem o aniversário em "Meu perfil". Ao enviar, a mensagem vai acompanhada de um cartão com a logo da escola.</p>
    ${blocoHoje}
    <div class="aniversario-filtro">
      <label class="teacher-label" for="aniversario-mes">Mês</label>
      <select id="aniversario-mes" class="teacher-text-input" data-action="noop">${opcoesMes}</select>
    </div>
    <div class="card flush">${lista}</div>
    ${semData ? `<p class="section-eyebrow" style="margin-top:10px;">${semData} aluno(s) ainda sem data de nascimento no cadastro. Dá pra preencher na ficha do aluno, na aba "Alunos" — os contratos novos já gravam a data sozinhos.</p>` : ""}
    ${profSemData ? `<p class="section-eyebrow" style="margin-top:6px;">${profSemData} professor(es) ainda não informaram o aniversário na ficha.</p>` : ""}`;
}

/* Bloco "Financeiro" dentro da ficha do aluno: lista as mensalidades já
   lançadas (com o pill de status calculado na hora) e o formulário pra
   lançar uma nova cobrança. Marcar como pago abre um miniformulário
   (forma + data) por linha; nada disso mexe em contrato nem em boleto. */
function financeiroAlunoSection(aluno){
  const mensalidades = (aluno.financeiro.mensalidades || [])
    .slice()
    .sort((a, b) => (b.vencimento || "").localeCompare(a.vencimento || ""));

  const linhas = mensalidades.map(m => {
    const atrasada = mensalidadeEstaAtrasada(m);
    const pillClasse = m.status === "pago" ? "pill-green" : (atrasada ? "pill-red" : "pill-gold");
    const pillTexto = m.status === "pago"
      ? `${ICONS.check} Pago`
      : (atrasada ? `${ICONS.clock} Atrasada há ${diasAtraso(m.vencimento)}d` : `${ICONS.clock} Pendente`);
    const detalhePagamento = m.status === "pago"
      ? `<div style="font-size:12px;color:var(--slate);margin-top:2px;">${escapeHtml(formaPagamentoLabel(m.formaPagamento))}${m.dataPagamento ? ` · pago em ${escapeHtml(formatarDataBr(m.dataPagamento))}` : ""}</div>`
      : "";
    return `
      <div class="row" style="flex-direction:column;align-items:stretch;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div>
            <div style="font-size:14.5px;font-weight:600;color:var(--ink);">${escapeHtml(competenciaLabel(m.competencia))}</div>
            <div style="font-size:12.5px;color:var(--slate);">${escapeHtml(formatarMoeda(m.valor))} · vence em ${escapeHtml(formatarDataBr(m.vencimento))}</div>
            ${detalhePagamento}
            ${anexosMensalidadeHtml(m)}
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="pill ${pillClasse}">${pillTexto}</span>
            <button type="button" class="attendance-btn" data-action="excluir-mensalidade" data-mens-id="${escapeHtml(m.id)}" aria-label="Excluir cobrança" title="Excluir cobrança">${ICONS.trash}</button>
          </div>
        </div>
      </div>`;
  }).join("") || `<div style="padding:20px;font-size:14px;color:var(--slate);">Nenhuma cobrança lançada ainda.</div>`;

  const formaAluno = state.alunoFinForma || "boleto";
  const alunoCamposForma = camposFormaPagamentoHtml("aluno-fin", formaAluno, {
    pix: state.alunoFinPix,
    pixTipo: state.alunoFinPixTipo,
    codigoBarras: state.alunoFinCodigoBarras,
    boletoArquivo: state.alunoFinBoletoArquivo,
    boletoLendo: state.alunoFinBoletoLendo,
    boletoComPix: state.alunoFinBoletoComPix,
    linkCartao: state.alunoFinLinkCartao,
  });

  return `
    <div class="aluno-modal-section">
      <h3 class="teacher-label">Financeiro</h3>
      <div class="card flush">${linhas}</div>
    </div>`;
}

/* Ficha do aluno — modal aberto ao clicar num aluno na aba "Alunos". Mostra
   contato editável, resumo de frequência/financeiro, responsáveis já
   vinculados, um formulário pra cadastrar um novo responsável e o botão
   de excluir o aluno (com confirmação em dois passos). */
function alunoDetalheModal(){
  if(!state.alunoDetalheId) return "";
  const aluno = (state.instAlunos || []).find(a => a.id === state.alunoDetalheId);
  if(!aluno) return "";

  // Turmas: as que ele já frequenta (com botão de tirar) + seletor pra
  // colocá-lo em outra. Vem de instTurmas (coleção "turmas").
  let turmasHtml;
  if(state.instTurmasCarregando && state.instTurmas === null){
    turmasHtml = `<p class="section-eyebrow" style="margin:6px 0;">Carregando turmas…</p>`;
  } else if(state.instTurmasErro || state.instTurmas === null){
    turmasHtml = `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin:6px 0;">${escapeHtml(state.instTurmasErro || "Não foi possível carregar as turmas agora.")}</p>`;
  } else {
    const dele = turmasDoAluno(aluno.nome);
    const disponiveis = state.instTurmas
      .filter(t => !dele.some(x => x.id === t.id))
      .sort((a, b) => String(a.nome || "").localeCompare(String(b.nome || "")));
    const listaHtml = dele.length
      ? `<div class="aluno-modal-resp-list">${dele.map(t => `
        <div class="aluno-modal-resp-item" style="align-items:flex-start;">
          <span>
            <span style="font-weight:600;color:var(--ink);font-size:13.5px;display:block;">${escapeHtml(t.nome)}</span>
            <span style="color:var(--slate);font-size:12px;">${escapeHtml([t.disciplina, t.horario, t.sala ? `Sala ${t.sala}` : "", t.desativada ? "Desativada (VIP cancelado)" : ""].filter(Boolean).join(" · ") || "—")}</span>
          </span>
          <button type="button" class="attendance-btn" data-action="remover-aluno-da-turma" data-turma="${escapeHtml(t.id)}" aria-label="Tirar da turma" title="Tirar da turma" ${state.alunoTurmaSalvando ? "disabled" : ""}>${ICONS.close}</button>
        </div>`).join("")}</div>`
      : `<p class="section-eyebrow" style="margin:6px 0;">Ainda não está em nenhuma turma.</p>`;
    const adicionarHtml = state.instTurmas.length === 0
      ? `<p class="section-eyebrow" style="margin:8px 0 0;">Nenhuma turma criada nesta unidade ainda — crie na aba "Turmas".</p>`
      : disponiveis.length === 0
        ? `<p class="section-eyebrow" style="margin:8px 0 0;">Este aluno já está em todas as turmas da unidade.</p>`
        : `<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;align-items:center;">
            <select id="aluno-turma-select" class="teacher-text-input" style="flex:1 1 220px;margin:0;">
              <option value="" ${!state.alunoTurmaSelecionada ? "selected" : ""} disabled>Escolha a turma</option>
              ${disponiveis.map(t => `<option value="${escapeHtml(t.id)}" ${state.alunoTurmaSelecionada === t.id ? "selected" : ""}>${escapeHtml(`${t.nome}${t.disciplina ? ` (${t.disciplina})` : ""}${t.horario ? ` · ${t.horario}` : ""}`)}</option>`).join("")}
            </select>
            <button type="button" class="teacher-primary-btn" style="margin-top:0;white-space:nowrap;" data-action="adicionar-aluno-na-turma" ${state.alunoTurmaSalvando ? "disabled" : ""}>${state.alunoTurmaSalvando ? "Salvando…" : "Adicionar à turma"}</button>
          </div>`;
    turmasHtml = `${listaHtml}${adicionarHtml}`;
  }

  let respHtml;
  if(state.alunoRespCarregando){
    respHtml = `<p class="section-eyebrow" style="margin:6px 0;">Carregando responsáveis…</p>`;
  } else if(!state.alunoRespVinculados || state.alunoRespVinculados.length === 0){
    respHtml = `<p class="section-eyebrow" style="margin:6px 0;">Nenhum responsável vinculado ainda.</p>`;
  } else {
    respHtml = `<div class="aluno-modal-resp-list">${state.alunoRespVinculados.map(r => `
      <div class="aluno-modal-resp-item">
        <span>
          <span style="font-weight:600;color:var(--ink);font-size:13.5px;display:block;">${escapeHtml(r.nome)}</span>
          ${r.parentesco ? `<span class="pill pill-gold" style="margin-top:3px;display:inline-block;">${escapeHtml(parentescoLabel(r.parentesco))}</span>` : `<span style="color:var(--slate);font-size:11.5px;">Parentesco não informado</span>`}
        </span>
        <span style="color:var(--slate);font-size:12px;text-align:right;">${escapeHtml(r.contato || "Sem contato informado")}${r.email ? `<br>${escapeHtml(r.email)}` : ""}</span>
      </div>`).join("")}</div>`;
  }

  const cancelarHtml = aluno.situacao === "cancelado" ? `
    <p class="section-eyebrow" style="margin:12px 0 0;">Matrícula cancelada${aluno.situacaoEm ? ` em ${escapeHtml(formatarDataBr(aluno.situacaoEm))}` : ""}. Ele não aparece mais nas turmas nem na chamada. Para reativar, mude a situação para “Ativo” e coloque-o na turma de novo.</p>`
    : state.alunoCancelConfirmando ? `
    <div class="aluno-modal-confirm" style="margin-top:12px;">
      <p>Cancelar a matrícula de <strong>${escapeHtml(aluno.nome)}</strong>? Ele sai de todas as turmas, deixa de ser contado na chamada e some das listas. O cadastro fica guardado como “Cancelado” (Estatísticas e histórico).</p>
      <input id="aluno-cancel-motivo" class="teacher-text-input" placeholder="Motivo do cancelamento (opcional)" value="${escapeHtml(state.alunoCancelMotivo)}" />
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px;">
        <button type="button" class="btn-danger" data-action="confirmar-cancelamento-aluno" ${state.alunoCancelando ? "disabled" : ""}>${state.alunoCancelando ? "Cancelando…" : "Sim, cancelar matrícula"}</button>
        <button type="button" class="btn-secondary" data-action="desistir-cancelamento-aluno" ${state.alunoCancelando ? "disabled" : ""}>Voltar</button>
      </div>
    </div>` : `
    <button type="button" class="btn-danger" style="margin-top:12px;" data-action="iniciar-cancelamento-aluno">Cancelar matrícula (aluno saiu da escola)</button>`;

  const excluirHtml = state.alunoExcluirConfirmando ? `
    <div class="aluno-modal-confirm">
      <p>Tem certeza? Essa ação apaga o cadastro do aluno e não pode ser desfeita.</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button type="button" class="btn-danger" data-action="confirmar-exclusao-aluno" ${state.alunoExcluindo ? "disabled" : ""}>${state.alunoExcluindo ? "Excluindo…" : `${ICONS.trash} Sim, excluir`}</button>
        <button type="button" class="btn-secondary" data-action="cancelar-exclusao-aluno" ${state.alunoExcluindo ? "disabled" : ""}>Cancelar</button>
      </div>
    </div>` : `
    <button type="button" class="btn-danger" data-action="iniciar-exclusao-aluno">${ICONS.trash} Excluir aluno</button>`;

  const abas = [
    { key: "dados", label: "Dados" },
    { key: "turmas", label: "Turmas" },
    { key: "financeiro", label: "Financeiro" },
    { key: "responsaveis", label: "Responsáveis" },
    { key: "saude", label: "Saúde" },
    { key: "acesso", label: "Acesso" },
  ];
  const aba = abas.some(a => a.key === state.alunoModalAba) ? state.alunoModalAba : "dados";

  const abaDados = `
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Dados do aluno</h3>
        <div class="am-grid">
          <div class="am-full">
            <label class="teacher-label" for="aluno-detalhe-nome">Nome do aluno</label>
            <input id="aluno-detalhe-nome" class="teacher-text-input" placeholder="Nome completo" value="${escapeHtml(state.alunoDetalheNomeInput)}" />
          </div>
          <div class="am-full">
            <label class="teacher-label" for="aluno-detalhe-contato">Contato</label>
            <input id="aluno-detalhe-contato" class="teacher-text-input" placeholder="WhatsApp (com DDD) ou e-mail" value="${escapeHtml(state.alunoDetalheContatoInput)}" />
          </div>
          <div>
            <label class="teacher-label" for="aluno-detalhe-nascimento">Data de nascimento</label>
            <input id="aluno-detalhe-nascimento" type="date" class="teacher-text-input" value="${escapeHtml(state.alunoDetalheNascimentoInput)}" />
          </div>
          <div>
            <label class="teacher-label" for="aluno-detalhe-sexo">Aluno(a) é</label>
            <select id="aluno-detalhe-sexo" class="teacher-text-input">
              <option value="" ${!state.alunoDetalheSexoInput ? "selected" : ""} disabled>Selecione</option>
              <option value="masculino" ${state.alunoDetalheSexoInput === "masculino" ? "selected" : ""}>Menino</option>
              <option value="feminino" ${state.alunoDetalheSexoInput === "feminino" ? "selected" : ""}>Menina</option>
            </select>
          </div>
        </div>
        <p class="section-eyebrow am-dica">Com a data preenchida o aluno aparece na aba "Aniversários". Menino/menina define a foto padrão da lista e da ficha.</p>
        <div class="am-rodape">
          <button type="button" class="teacher-primary-btn" data-action="salvar-aluno-contato" ${state.alunoDetalheSalvandoContato ? "disabled" : ""}>${state.alunoDetalheSalvandoContato ? "Salvando…" : "Salvar dados"}</button>
        </div>
      </div>

      <div class="aluno-modal-section">
        <h3 class="teacher-label">Situação na escola</h3>
        <div class="am-grid">
          <div>
            <label class="teacher-label" for="aluno-sit-situacao">Situação</label>
            <select id="aluno-sit-situacao" class="teacher-text-input">
              <option value="ativo" ${state.alunoSitSituacao === "ativo" ? "selected" : ""}>Ativo</option>
              <option value="inativo" ${state.alunoSitSituacao === "inativo" ? "selected" : ""}>Inativo (pausou ou trancou)</option>
              <option value="cancelado" ${state.alunoSitSituacao === "cancelado" ? "selected" : ""}>Cancelado (saiu da escola)</option>
            </select>
          </div>
          <div>
            <label class="teacher-label" for="aluno-sit-matricula">Matriculado em</label>
            <input id="aluno-sit-matricula" type="date" class="teacher-text-input" value="${escapeHtml(state.alunoSitMatricula)}" />
          </div>
          ${state.alunoSitSituacao !== "ativo" ? `
          <div>
            <label class="teacher-label" for="aluno-sit-data">${state.alunoSitSituacao === "cancelado" ? "Data do cancelamento" : "Inativo desde"}</label>
            <input id="aluno-sit-data" type="date" class="teacher-text-input" value="${escapeHtml(state.alunoSitData)}" />
          </div>
          <div>
            <label class="teacher-label" for="aluno-sit-motivo">Motivo (opcional)</label>
            <input id="aluno-sit-motivo" class="teacher-text-input" placeholder="Motivo" value="${escapeHtml(state.alunoSitMotivo)}" />
          </div>` : ""}
        </div>
        <p class="section-eyebrow am-dica">Alimenta a aba Estatísticas (alunos novos, ativos, inativos e cancelamentos).</p>
        ${state.alunoSitErro ? `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin-top:8px;">${escapeHtml(state.alunoSitErro)}</p>` : ""}
        ${state.alunoSitMensagem ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(state.alunoSitMensagem)}</p>` : ""}
        <div class="am-rodape">
          <button type="button" class="teacher-primary-btn" data-action="salvar-situacao-aluno" ${state.alunoSitSalvando ? "disabled" : ""}>${state.alunoSitSalvando ? "Salvando…" : "Salvar situação"}</button>
        </div>
      </div>`;

  const abaTurmas = `
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Turmas</h3>
        ${turmasHtml}
        ${state.alunoTurmaErro ? `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin-top:8px;">${escapeHtml(state.alunoTurmaErro)}</p>` : ""}
        ${state.alunoTurmaMensagem ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(state.alunoTurmaMensagem)}</p>` : ""}
      </div>
      ${renovacoesAlunoSection(aluno)}
      ${contratosAlunoSection(aluno)}`;

  const abaFinanceiro = `
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Frequência</h3>
        <p class="section-eyebrow" style="margin:0;">${aluno.presenca.percentual}% de presença · ${aluno.presenca.faltasMes} faltas no mês</p>
      </div>
      ${financeiroAlunoSection(aluno)}`;

  const abaResponsaveis = `
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Responsáveis vinculados</h3>
        ${respHtml}
      </div>
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Cadastrar responsável</h3>
        <div class="am-grid">
          <div class="am-full"><input id="aluno-resp-nome" class="teacher-text-input" placeholder="Nome completo do responsável" value="${escapeHtml(state.alunoRespNome)}" /></div>
          <div><input id="aluno-resp-contato" class="teacher-text-input" placeholder="Contato (opcional)" value="${escapeHtml(state.alunoRespContato)}" /></div>
          <div>${parentescoSelectHtml("aluno-resp-parentesco", state.alunoRespParentesco)}</div>
        </div>
        ${state.alunoRespErro ? `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin-top:8px;">${escapeHtml(state.alunoRespErro)}</p>` : ""}
        ${state.alunoRespMensagem ? `<p class="teacher-success" style="margin-top:8px;">${escapeHtml(state.alunoRespMensagem)}</p>` : ""}
        <div class="am-rodape">
          <button type="button" class="teacher-primary-btn" data-action="cadastrar-responsavel-do-aluno" ${state.alunoRespSalvando ? "disabled" : ""}>${state.alunoRespSalvando ? "Salvando…" : "Cadastrar e vincular"}</button>
        </div>
      </div>`;

  const abaSaude = alunoFichaSecretariaHtml(aluno);

  const abaAcesso = `
      <div class="aluno-modal-section">
        <h3 class="teacher-label">Acesso ao app</h3>
        <p class="section-eyebrow" style="margin:0 0 10px;">${aluno.email ? `Entra com <strong style="color:var(--ink);">${escapeHtml(aluno.email)}</strong>` : "E-mail de acesso não registrado neste cadastro."}</p>
        <button type="button" class="btn-secondary" data-action="abrir-acesso-usuario" data-tipo="aluno" data-id="${escapeHtml(aluno.id)}" data-uid="${escapeHtml(aluno.uid || "")}" data-nome="${escapeHtml(aluno.nome)}" data-email="${escapeHtml(aluno.email || "")}">${ICONS.key} Trocar senha / gerenciar acesso</button>
      </div>

      <div class="aluno-modal-section aluno-modal-danger">
        <h3 class="teacher-label">Zona de perigo</h3>
        <p class="section-eyebrow" style="margin:0 0 12px;">Ações que mudam ou apagam o cadastro. Cada uma pede uma confirmação.</p>
        <div class="am-perigo-lista">
          ${(aluno.uid || aluno.email) ? `<div class="am-perigo-item">${state.alunoLoginConfirmando ? `
          <div class="aluno-modal-confirm">
            <p>Remover o login deste aluno? O cadastro e o histórico continuam; só o e-mail e a senha deixam de funcionar.</p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;">
              <button type="button" class="btn-danger" data-action="confirmar-remover-login-aluno" ${state.alunoDetalheSalvandoContato ? "disabled" : ""}>Sim, remover login</button>
              <button type="button" class="btn-secondary" data-action="cancelar-remover-login-aluno">Cancelar</button>
            </div>
          </div>` : `
          <button type="button" class="btn-danger" data-action="remover-login-aluno">${ICONS.trash} Remover login do aluno</button>`}</div>` : ""}
          <div class="am-perigo-item">${cancelarHtml}</div>
          <div class="am-perigo-item">${excluirHtml}</div>
        </div>
      </div>`;

  const conteudoAba = { dados: abaDados, turmas: abaTurmas, financeiro: abaFinanceiro, responsaveis: abaResponsaveis, saude: abaSaude, acesso: abaAcesso }[aba];

  // O fundo escuro não fecha mais a ficha ao toque: um toque perdido (ou o fim de uma rolagem)
  // fazia a pessoa perder o que tinha digitado. Fecha só pelo X.
  return `
  <div class="aluno-modal-backdrop aluno-modal-backdrop-ficha">
    <div class="aluno-modal aluno-modal-ficha" role="dialog" aria-modal="true" aria-label="Ficha do aluno" data-action="noop">
      <div class="aluno-modal-head">
        <div class="ficha-cabecalho-com-foto">
          ${avatarHtml(fotoDoAluno(aluno), aluno.foto, "avatar-foto-grande")}
          <div>
            <h2>${escapeHtml(aluno.nome)}</h2>
            <p class="section-eyebrow" style="margin:2px 0 0;">${escapeHtml(aluno.turma)}</p>
            ${aluno.idAluno ? `<span class="id-aluno-tag">ID ${escapeHtml(aluno.idAluno)}</span>` : ""}
          </div>
        </div>
        <button type="button" class="secretaria-modal-close" style="color:var(--slate);" data-action="fechar-aluno-modal" aria-label="Fechar">${ICONS.close}</button>
      </div>

      <div class="am-aba-barra" role="tablist">
        ${abas.map(a => `<button type="button" role="tab" aria-selected="${a.key === aba}" class="am-aba${a.key === aba ? " ativa" : ""}" data-action="aluno-modal-aba" data-aba="${a.key}">${a.label}</button>`).join("")}
      </div>

      <div class="aluno-modal-corpo">
        ${conteudoAba}
        ${state.alunoDetalheErro ? `<p class="teacher-error" style="color:var(--red);font-size:12.5px;margin-top:12px;">${escapeHtml(state.alunoDetalheErro)}</p>` : ""}
        ${state.alunoDetalheMensagem ? `<p class="teacher-success" style="margin-top:12px;">${escapeHtml(state.alunoDetalheMensagem)}</p>` : ""}
      </div>
    </div>
  </div>`;
}

/* ================================================================== */
/* Eventos — delegação, ligados uma única vez em #app                  */
/* ================================================================== */
/* ================================================================== */
/* Avaliações — boletim de Inglês (Report Card) + avaliação institucional */
/* ------------------------------------------------------------------
   Toda a parte visual e de cálculo está em avaliacoes.js; aqui ficam só
   as leituras/gravações no Firestore e as telas que dependem do state.

   Quem vê o quê:
     aluno / responsável  -> Boletim (só se o aluno é de Inglês) e
                             Avaliação institucional (todos)
     secretaria           -> Boletim (preenche/edita) e resultado da
                             Avaliação institucional
     professor            -> só o Boletim das turmas de Inglês dele
   ------------------------------------------------------------------ */
function mensagemErroAvaliacoes(err){
  console.error("Erro nas avaliações:", err?.code, err);
  const codigo = err?.code ? ` (${err.code})` : "";
  if(err?.code === "permission-denied"){
    return `O servidor não liberou o acesso às avaliações${codigo}. Avise o suporte técnico: as regras do Firestore precisam liberar as coleções novas (veja AVALIACOES.md).`;
  }
  if(err?.code === "failed-precondition"){
    return `O Firestore pediu um índice para montar as avaliações${codigo}. Avise o suporte técnico (o link para criar aparece no console do navegador, F12).`;
  }
  return `Não foi possível carregar as avaliações agora${codigo}. Tente de novo.`;
}

/* Aluno que não é de Inglês não tem boletim: cai direto na avaliação institucional. */
function avalSubEfetiva(student){
  if(!student || !ehAlunoDeIngles(student.turma)) return "institucional";
  return state.aval.sub === "institucional" ? "institucional" : "boletim";
}

/* ---------------- lado do aluno / responsável ---------------- */
async function carregarAvaliacoesDoAluno(student, forcar = false){
  if(!student) return;
  if(avalSubEfetiva(student) === "boletim") return carregarBoletinsDoAluno(student, forcar);
  return carregarAvaliacaoInstitucionalDoAluno(student, forcar);
}

/* Boletins do aluno (coleção boletinsIngles) — mesmo padrão de cache do
   carregarBoletimDoAluno: uma leitura filtrando por escolaId + alunoKey. */
async function carregarBoletinsDoAluno(student, forcar = false){
  const a = state.aval;
  const cache = a.boletimCache[student.id] || (a.boletimCache[student.id] = { registros: [], carregando: false, erro: "", carregadoEm: 0 });
  if(cache.carregando) return;
  if(!forcar && cache.carregadoEm && Date.now() - cache.carregadoEm < CALENDARIO_ATUALIZA_APOS_MS) return;

  cache.carregando = true;
  cache.erro = "";
  render();
  try {
    const chave = chaveAluno(student.escolaId, student.nome);
    const snap = await getDocs(query(collection(db, "boletinsIngles"), where("escolaId", "==", student.escolaId), where("alunoKey", "==", chave)));
    cache.registros = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((x, y) => (y.atualizadoEm || "").localeCompare(x.atualizadoEm || ""));
    cache.carregadoEm = Date.now();
  } catch(err){
    cache.erro = mensagemErroAvaliacoes(err);
  } finally {
    cache.carregando = false;
    render();
  }
}

/* Uma resposta por pessoa, por aluno e por semestre: o id é fixo, então
   responder de novo atualiza em vez de duplicar. */
function avalInstDocId(periodo, uid, alunoNome){
  return `${periodo}_${uid}_${slugNome(alunoNome, "aluno")}`;
}

async function carregarAvaliacaoInstitucionalDoAluno(student, forcar = false){
  const a = state.aval;
  carregarConfigAvaliacaoInstitucional(student.escolaId, forcar);
  const cache = a.instCache[student.id] || (a.instCache[student.id] = { registro: null, carregando: false, erro: "", carregadoEm: 0 });
  if(cache.carregando) return;
  if(!forcar && cache.carregadoEm && Date.now() - cache.carregadoEm < CALENDARIO_ATUALIZA_APOS_MS) return;

  cache.carregando = true;
  cache.erro = "";
  render();
  try {
    const id = avalInstDocId(periodoAtual(), state.authUser.uid, student.nome);
    const snap = await getDoc(doc(db, "avaliacoesInstitucionais", id));
    cache.registro = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    cache.carregadoEm = Date.now();
    // refaz o formulário em cima da resposta carregada, se a pessoa ainda não digitou nada
    const f = a.instForm;
    const vazio = !f || (Object.keys(f.respostas || {}).length === 0 && !(f.comentario || "").trim());
    if(a.instFormAlunoId !== student.id || vazio) a.instFormAlunoId = null;
  } catch(err){
    cache.erro = mensagemErroAvaliacoes(err);
  } finally {
    cache.carregando = false;
    render();
  }
}

/* Formulário em edição do aluno atual (nasce da resposta já enviada, se houver). */
function avalInstFormDe(student){
  const a = state.aval;
  if(a.instFormAlunoId !== student.id || !a.instForm){
    const reg = a.instCache[student.id]?.registro;
    a.instForm = { respostas: { ...(reg?.respostas || {}) }, comentario: reg?.comentario || "" };
    a.instFormAlunoId = student.id;
  }
  return a.instForm;
}

async function enviarAvaliacaoInstitucional(student){
  const a = state.aval;
  const config = avalConfigAtual(student.escolaId);
  if(!config.ativo){
    a.instErro = "A secretaria bloqueou novas respostas no momento. Tente de novo mais tarde.";
    a.instOk = false;
    render();
    return;
  }
  const form = avalInstFormDe(student);
  const erro = validarAvaliacaoInstitucional(form, config.perguntas);
  if(erro){
    a.instErro = erro;
    a.instOk = false;
    render();
    return;
  }
  a.instErro = "";
  a.instOk = false;
  a.instSalvando = true;
  render();
  try {
    const periodo = periodoAtual();
    const uid = state.authUser.uid;
    const id = avalInstDocId(periodo, uid, student.nome);
    const cache = a.instCache[student.id] || (a.instCache[student.id] = { registro: null, carregando: false, erro: "", carregadoEm: 0 });
    const agora = new Date().toISOString();
    const payload = {
      periodo,
      escolaId: student.escolaId,
      autorId: uid,
      autorRole: state.perfil?.role === "responsavel" ? "responsavel" : "aluno",
      alunoKey: chaveAluno(student.escolaId, student.nome),
      curso: student.turma || "",
      respostas: respostasLimpas(form, config.perguntas),
      comentario: (form.comentario || "").trim(),
      criadoEm: cache.registro?.criadoEm || agora,
      atualizadoEm: agora,
    };
    await setDoc(doc(db, "avaliacoesInstitucionais", id), payload);
    cache.registro = { id, ...payload };
    cache.carregadoEm = Date.now();
    a.instOk = true;
  } catch(err){
    console.error("Erro ao enviar a avaliação institucional:", err?.code, err);
    a.instErro = "Não foi possível enviar sua avaliação. Tente de novo.";
  } finally {
    a.instSalvando = false;
    render();
  }
}

/* ---------------- lado de quem preenche o boletim (professor / secretaria) ---------------- */
function avalTurmasDeIngles(){
  const lista = state.screen === "instituicao" ? (state.instTurmas || []) : (state.data.professorTurmas || []);
  return lista.filter(t => ehAlunoDeIngles(t.disciplina || t.nome));
}

function avalTurmaAtual(){
  return avalTurmasDeIngles().find(t => t.id === state.aval.turmaId) || null;
}

/* Nome pré-preenchido em "Teacher’s Name": o próprio professor logado, ou
   o professor vinculado à turma (quando quem preenche é a secretaria). */
function avalNomeDoProfessor(turma){
  if(state.screen === "professor") return state.data.professorNome || "";
  const prof = (state.gestaoProfessores || []).find(p => p.id === turma.professorId);
  return prof?.nome || "";
}

async function carregarBoletinsDaTurma(turma){
  const a = state.aval;
  a.carregando = true;
  a.erro = "";
  render();
  try {
    /* A regra de leitura de boletinsIngles exige provar, pela própria consulta,
       que o professor é o dono (professorId) ou que a pessoa é da unidade
       (escolaId). Só com turmaId o Firestore recusa (permission-denied). */
    const filtroAcesso = state.screen === "professor"
      ? where("professorId", "==", state.authUser.uid)
      : where("escolaId", "==", turma.escolaId);
    const snap = await getDocs(query(collection(db, "boletinsIngles"), where("turmaId", "==", turma.id), filtroAcesso));
    if(a.turmaId !== turma.id) return;   // a pessoa já trocou de turma
    a.lista = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    a.listaTurmaId = turma.id;
  } catch(err){
    if(a.turmaId === turma.id){
      a.lista = [];
      a.listaTurmaId = turma.id;
      a.erro = mensagemErroAvaliacoes(err);
    }
  } finally {
    a.carregando = false;
    render();
  }
}

function avalAbrirAluno(alunoNome){
  const a = state.aval;
  const turma = avalTurmaAtual();
  if(!turma) return;
  const existente = (a.lista || []).find(b => b.alunoNome === alunoNome);
  if(existente){
    a.form = boletimParaForm(existente);
  } else {
    const ref = (a.lista || [])[0];   // repete livro/grupo/professor já usados na turma
    a.form = boletimFormVazio({
      livro: ref?.livro || "",
      grupo: ref?.grupo || turma.nome || "",
      professor: ref?.professorNome || avalNomeDoProfessor(turma),
    });
  }
  a.alunoNome = alunoNome;
  a.formErro = "";
  a.formOk = false;
  a.impressaoErro = "";
  render();
}

/* Campos de texto do editor guardam o valor sem re-renderizar (o cursor não pula). */
function avalAtualizarCampo(campo, valor){
  const f = state.aval.form;
  if(!f) return;
  if(campo.startsWith("extra.")){
    const k = campo.slice(6);
    if(Object.prototype.hasOwnProperty.call(f.extra, k)) f.extra[k] = valor;
    return;
  }
  if(["livro", "grupo", "professor", "feedback"].includes(campo)) f[campo] = valor;
}

/* Um documento por aluno por turma: reabrir e salvar de novo atualiza. */
async function salvarBoletimIngles(turma, alunoNome, form){
  const dados = formParaBoletim(form);
  const id = `${turma.id}_${slugNome(alunoNome, "aluno")}`;
  const payload = {
    alunoKey: chaveAluno(turma.escolaId, alunoNome),
    alunoNome,
    escolaId: turma.escolaId,
    turmaId: turma.id,
    turmaNome: turma.nome || "",
    livro: dados.livro,
    grupo: dados.grupo,
    professorNome: dados.professorNome,
    professorId: turma.professorId || (state.screen === "professor" ? state.authUser.uid : ""),
    sem1: dados.sem1,
    sem2: dados.sem2,
    extra: dados.extra,
    feedback: dados.feedback,
    atualizadoEm: new Date().toISOString(),
    atualizadoPorId: state.authUser.uid,
    atualizadoPorNome: state.screen === "professor" ? (state.data.professorNome || "") : (state.perfil?.nome || "Secretaria"),
  };
  await setDoc(doc(db, "boletinsIngles", id), payload);
  return { id, ...payload };
}

/* Ao abrir a aba: o professor com uma turma de Inglês só já cai nela. */
function avalAbrirNoProfessor(){
  const turmas = avalTurmasDeIngles();
  if(turmas.length === 1 && !state.aval.turmaId){
    state.aval.turmaId = turmas[0].id;
    carregarBoletinsDaTurma(turmas[0]);
  }
}

/* Secretaria: precisa das turmas (seletor), dos professores (nome no
   boletim) e, se estiver na sub-aba institucional, do resultado. */
function avalAbrirNaInstituicao(){
  const escolaId = state.escolaSelecionadaId;
  if(!escolaId) return;
  if((state.instTurmas === null || state.instTurmasEscolaId !== escolaId) && !state.instTurmasCarregando){
    carregarTurmasDaInstituicao(escolaId);
  }
  if((state.gestaoProfessores === null || state.gestaoEquipeEscolaId !== escolaId) && !state.gestaoEquipeCarregando){
    carregarEquipeDaEscola(escolaId);
  }
  if(state.aval.sub === "institucional"){
    carregarResultadosInstitucionais(escolaId);
    carregarConfigAvaliacaoInstitucional(escolaId);
  }
}

async function carregarResultadosInstitucionais(escolaId, forcar = false){
  const a = state.aval;
  if(a.resultadosCarregando) return;
  const r = a.resultados;
  if(!forcar && r && r.escolaId === escolaId && r.periodo === a.periodo && Date.now() - r.carregadoEm < CALENDARIO_ATUALIZA_APOS_MS) return;

  a.resultadosCarregando = true;
  a.resultadosErro = "";
  render();
  try {
    const periodo = a.periodo;
    const snap = await getDocs(query(collection(db, "avaliacoesInstitucionais"), where("escolaId", "==", escolaId), where("periodo", "==", periodo)));
    a.resultados = { escolaId, periodo, registros: snap.docs.map(d => ({ id: d.id, ...d.data() })), carregadoEm: Date.now() };
  } catch(err){
    a.resultadosErro = mensagemErroAvaliacoes(err);
  } finally {
    a.resultadosCarregando = false;
    render();
  }
}

/* ---------------- configuração (perguntas + liga/desliga) ---------------- */
/* Um só cache por escola: serve tanto pra secretaria (que edita) quanto
   pro aluno/responsável (que só lê, pra saber se está aberta e quais são
   as perguntas de hoje). Sem documento salvo ainda, vale o padrão. */
async function carregarConfigAvaliacaoInstitucional(escolaId, forcar = false){
  if(!escolaId) return;
  const a = state.aval;
  const cache = a.instConfigCache[escolaId] || (a.instConfigCache[escolaId] = { config: null, carregando: false, erro: "", carregadoEm: 0 });
  if(cache.carregando) return;
  if(!forcar && cache.carregadoEm && Date.now() - cache.carregadoEm < CALENDARIO_ATUALIZA_APOS_MS) return;

  cache.carregando = true;
  cache.erro = "";
  render();
  try {
    const snap = await getDoc(doc(db, "avaliacaoInstConfig", escolaId));
    cache.config = avalConfigDeDocumento(snap.exists() ? snap.data() : null);
    cache.carregadoEm = Date.now();
  } catch(err){
    cache.erro = mensagemErroAvaliacoes(err);
  } finally {
    cache.carregando = false;
    render();
  }
}

/* Configuração efetiva já carregada pra uma escola (ou o padrão, se
   ainda não chegou/não existe documento). */
function avalConfigAtual(escolaId){
  return state.aval.instConfigCache[escolaId]?.config || avalConfigPadrao();
}

/* Rascunho em edição da secretaria — nasce de uma cópia da configuração
   carregada, pra dar pra mexer (adicionar/remover/editar pergunta, ligar
   e desligar) sem afetar o que já está salvo até clicar em "Salvar". */
function avalConfigFormDe(escolaId){
  const a = state.aval;
  const cache = a.instConfigCache[escolaId];
  const carregado = !!(cache && cache.carregadoEm);
  // Nasce do padrão provisório antes da leitura terminar; assim que o
  // documento de verdade chega, o rascunho é refeito em cima dele UMA
  // vez só — depois disso, as edições da secretaria são preservadas
  // mesmo que o cache seja atualizado de novo em segundo plano.
  if(a.configEscolaId !== escolaId || !a.configForm || (carregado && !a.configFormCarregado)){
    const atual = avalConfigAtual(escolaId);
    a.configForm = { ativo: atual.ativo, perguntas: atual.perguntas.map(p => ({ ...p })) };
    a.configEscolaId = escolaId;
    a.configFormCarregado = carregado;
    a.configErro = "";
    a.configOk = false;
  }
  return a.configForm;
}

function avalConfigToggleAtivo(escolaId){
  const f = avalConfigFormDe(escolaId);
  f.ativo = !f.ativo;
  state.aval.configOk = false;
}

function avalConfigAtualizarPergunta(escolaId, idx, texto){
  const f = avalConfigFormDe(escolaId);
  if(f.perguntas[idx]) f.perguntas[idx].texto = texto;
  state.aval.configOk = false;
}

function avalConfigAdicionarPergunta(escolaId){
  const f = avalConfigFormDe(escolaId);
  f.perguntas.push({ id: novoIdPergunta("nova pergunta", f.perguntas), texto: "" });
  state.aval.configOk = false;
}

function avalConfigRemoverPergunta(escolaId, idx){
  const f = avalConfigFormDe(escolaId);
  if(f.perguntas.length <= 1) return;
  f.perguntas.splice(idx, 1);
  state.aval.configOk = false;
}

function avalConfigRestaurarPadrao(escolaId){
  const a = state.aval;
  const padrao = avalConfigPadrao();
  a.configForm = { ativo: a.configForm ? a.configForm.ativo : padrao.ativo, perguntas: padrao.perguntas };
  a.configEscolaId = escolaId;
  a.configOk = false;
}

async function salvarConfigAvaliacaoInstitucional(escolaId){
  const a = state.aval;
  const form = avalConfigFormDe(escolaId);
  const erro = validarConfigPerguntas(form.perguntas);
  if(erro){
    a.configErro = erro;
    a.configOk = false;
    render();
    return;
  }
  a.configErro = "";
  a.configOk = false;
  a.configSalvando = true;
  render();
  try {
    const payload = {
      ativo: !!form.ativo,
      perguntas: form.perguntas.map(p => ({ id: p.id, texto: p.texto.trim() })),
      atualizadoEm: new Date().toISOString(),
      atualizadoPorId: state.authUser.uid,
    };
    await setDoc(doc(db, "avaliacaoInstConfig", escolaId), payload);
    const cache = a.instConfigCache[escolaId] || (a.instConfigCache[escolaId] = { config: null, carregando: false, erro: "", carregadoEm: 0 });
    cache.config = avalConfigDeDocumento(payload);
    cache.carregadoEm = Date.now();
    a.configOk = true;
  } catch(err){
    console.error("Erro ao salvar a configuração da avaliação institucional:", err?.code, err);
    a.configErro = "Não foi possível salvar a configuração. Tente de novo.";
  } finally {
    a.configSalvando = false;
    render();
  }
}

/* ---------------- telas ---------------- */
const AVAL_SUBS = [
  { key: "boletim", label: "Boletim", desc: "Report Card de Inglês" },
  { key: "institucional", label: "Avaliação institucional", desc: "Sua opinião sobre o Educa+" },
];

/* Aluno e responsável (papel só muda o texto). */
function avaliacoesAlunoView(student, papel){
  if(!student){
    return `<h2 class="section-title">Avaliações</h2><p class="section-eyebrow">Nenhum aluno vinculado.</p>`;
  }
  const ingles = ehAlunoDeIngles(student.turma);
  const sub = avalSubEfetiva(student);
  const subs = ingles ? avalSubAbasHtml(AVAL_SUBS, sub) : "";
  const corpo = sub === "boletim" ? avalBoletimAlunoView(student) : avalInstitucionalAlunoView(student);
  return `
    <h2 class="section-title">Avaliações</h2>
    <p class="section-eyebrow">${escapeHtml(student.nome)} · ${escapeHtml(student.turma)}</p>
    ${subs}
    ${corpo}`;
}

function avalBoletimAlunoView(student){
  const a = state.aval;
  const cache = a.boletimCache[student.id] || { registros: [], carregando: false, erro: "" };
  const erroMsg = msg => `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:13px;">${escapeHtml(msg)}</p>`;

  if(cache.erro) return erroMsg(cache.erro);
  if(cache.carregando && cache.registros.length === 0) return `<p class="section-eyebrow">Carregando boletim…</p>`;
  if(cache.registros.length === 0){
    return `<div class="card flush"><div style="padding:20px;font-size:14px;color:var(--slate);">O boletim ainda não foi lançado pelo professor.</div></div>`;
  }
  return cache.registros.map(b => `
    <div class="teacher-panel aval-boletim">
      ${boletimHtml({ alunoNome: b.alunoNome || student.nome, form: boletimParaForm(b), editavel: false })}
      <div class="aval-acoes">
        <button type="button" class="attendance-btn" data-action="aval-imprimir" data-src="registro" data-id="${escapeHtml(b.id)}">Imprimir / salvar PDF</button>
        <span class="aval-atualizado">Atualizado em ${escapeHtml((b.atualizadoEm || "").slice(0, 10).split("-").reverse().join("/"))}</span>
      </div>
    </div>`).join("") + (a.impressaoErro ? erroMsg(a.impressaoErro) : "");
}

function avalInstitucionalAlunoView(student){
  const a = state.aval;
  const cache = a.instCache[student.id] || { registro: null, carregando: false, erro: "" };
  if(cache.erro){
    return `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:13px;">${escapeHtml(cache.erro)}</p>`;
  }
  if(cache.carregando && !cache.registro){
    return `<p class="section-eyebrow">Carregando avaliação…</p>`;
  }
  const config = avalConfigAtual(student.escolaId);
  return avaliacaoInstitucionalHtml({
    periodo: periodoAtual(),
    perguntas: config.perguntas,
    bloqueada: !config.ativo,
    form: avalInstFormDe(student),
    jaRespondeu: !!cache.registro,
    salvando: a.instSalvando,
    erro: a.instErro,
    ok: a.instOk,
  });
}

/* Professor: só o boletim das turmas de Inglês dele. */
function avaliacoesProfessorView(){
  return `
    <h2 class="section-title">Avaliações</h2>
    <p class="section-eyebrow">Boletim (Report Card) dos alunos de Inglês.</p>
    ${avalGestaoBoletimView(avalTurmasDeIngles())}`;
}

/* Secretaria: preenche o boletim e acompanha a avaliação institucional. */
function avaliacoesInstituicaoView(school){
  const sub = state.aval.sub === "institucional" ? "institucional" : "boletim";
  const subs = avalSubAbasHtml([
    { key: "boletim", label: "Boletim", desc: "Report Card dos alunos de Inglês" },
    { key: "institucional", label: "Avaliação institucional", desc: "Respostas de alunos e responsáveis" },
  ], sub);

  let corpo;
  if(sub === "boletim"){
    corpo = avalGestaoBoletimView(avalTurmasDeIngles());
  } else {
    const escolaId = state.escolaSelecionadaId;
    const configCache = state.aval.instConfigCache[escolaId] || { config: null, carregando: false };
    const config = avalConfigFormDe(escolaId);
    const painelConfig = avalConfigInstitucionalHtml({
      form: config,
      carregando: configCache.carregando && !configCache.config,
      salvando: state.aval.configSalvando,
      erro: state.aval.configErro,
      ok: state.aval.configOk,
    });

    const r = state.aval.resultados;
    const resultados = (r && r.escolaId === escolaId && r.periodo === state.aval.periodo) ? r : null;
    const painelResultados = resultadosInstitucionaisHtml({
      periodo: state.aval.periodo,
      perguntas: avalConfigAtual(escolaId).perguntas,
      resultados,
      carregando: state.aval.resultadosCarregando,
      erro: state.aval.resultadosErro,
    });
    corpo = `${painelConfig}<div style="height:24px;"></div>${painelResultados}`;
  }
  return `
    <h2 class="section-title">Avaliações</h2>
    <p class="section-eyebrow">${escapeHtml(school?.nome || "")}</p>
    ${subs}
    ${corpo}`;
}

/* Lista de turmas -> lista de alunos -> editor do Report Card.
   Compartilhada pelo professor e pela secretaria. */
function avalGestaoBoletimView(turmas){
  const a = state.aval;
  const erroMsg = msg => `<p class="teacher-error" style="color:var(--red,#C4544A);font-size:12.5px;margin:8px 0;">${escapeHtml(msg)}</p>`;

  if(state.screen === "instituicao" && state.instTurmasCarregando && turmas.length === 0){
    return `<p class="section-eyebrow">Carregando turmas…</p>`;
  }
  if(turmas.length === 0){
    return `<p class="section-eyebrow">Nenhuma turma de Inglês disponível ainda.</p>`;
  }

  const turma = turmas.find(t => t.id === a.turmaId) || null;
  const seletor = `<div class="teacher-class-list">${turmas.map(t => `
    <button type="button" class="teacher-class-card ${turma && t.id === turma.id ? "active" : ""}" data-action="aval-turma" data-id="${escapeHtml(t.id)}">
      <span>${escapeHtml(t.horario || "")}</span><strong>${escapeHtml(t.nome)}</strong><small>${escapeHtml(t.escola || "")} · ${(t.alunos || []).length} aluno(s)</small>
    </button>`).join("")}</div>`;

  if(!turma) return `<p class="section-eyebrow">Escolha a turma para preencher os boletins.</p>${seletor}`;
  if(a.carregando && a.listaTurmaId !== turma.id){
    return `${seletor}<p class="section-eyebrow">Carregando boletins desta turma…</p>`;
  }

  // ---- editor de um aluno ----
  if(a.alunoNome && a.form){
    return `
      ${seletor}
      <div class="teacher-panel">
        <div class="teacher-panel-head">
          <div><h2>${escapeHtml(a.alunoNome)}</h2><p>${escapeHtml(turma.nome)} · Report Card</p></div>
          <button type="button" class="attendance-btn" data-action="aval-voltar">${ICONS.chevronLeft} Voltar à lista</button>
        </div>
        ${boletimHtml({ alunoNome: a.alunoNome, form: a.form, editavel: true })}
        <div class="aval-acoes">
          <button type="button" class="teacher-primary-btn" data-action="aval-salvar" ${a.salvando ? "disabled" : ""}>${a.salvando ? "Salvando…" : "Salvar boletim"}</button>
          <button type="button" class="attendance-btn" data-action="aval-imprimir" data-src="form">Imprimir / salvar PDF</button>
        </div>
        ${a.formErro ? erroMsg(a.formErro) : ""}
        ${a.impressaoErro ? erroMsg(a.impressaoErro) : ""}
        ${a.formOk ? `<p class="teacher-success">Boletim salvo — já aparece para o aluno e o responsável.</p>` : ""}
      </div>`;
  }

  // ---- lista de alunos da turma ----
  const lista = state.aval.listaTurmaId === turma.id ? (a.lista || []) : [];
  const alunos = turma.alunos || [];
  const linhas = alunos.length ? alunos.map(nome => {
    const b = lista.find(x => x.alunoNome === nome);
    return `
      <div class="row">
        <div>
          <strong style="display:block;font-size:14px;color:var(--ink);">${escapeHtml(nome)}</strong>
          <span style="font-size:12px;color:var(--slate);">${b ? "Atualizado em " + escapeHtml((b.atualizadoEm || "").slice(0, 10).split("-").reverse().join("/")) : "Ainda não preenchido"}</span>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span class="pill ${b ? "pill-green" : "pill-gold"}">${b ? "Preenchido" : "Pendente"}</span>
          <button type="button" class="attendance-btn" data-action="aval-abrir-aluno" data-aluno="${escapeHtml(nome)}">${b ? `${ICONS.pencil} Editar` : "Preencher"}</button>
        </div>
      </div>`;
  }).join("") : `<div style="padding:20px;font-size:14px;color:var(--slate);">Esta turma ainda não tem alunos.</div>`;

  return `
    ${seletor}
    <div class="teacher-panel">
      <div class="teacher-panel-head"><div><h2>${escapeHtml(turma.nome)}</h2><p>${escapeHtml(turma.escola || "")} · ${escapeHtml(turma.disciplina || "")}</p></div></div>
      ${a.erro ? erroMsg(a.erro) : ""}
      <div class="card flush">${linhas}</div>
    </div>`;
}

function bindEvents(){
  app.addEventListener("submit", async (e) => {
    if(e.target && e.target.id === "login-form"){
      e.preventDefault();
      const email = document.getElementById("login-identifier").value.trim();
      const senha = document.getElementById("login-password").value;
      if(!email || !senha){
        state.loginErro = "Informe e-mail e senha.";
        render();
        return;
      }
      state.loginCarregando = true;
      state.loginErro = "";
      state.loginAviso = "";
      render();
      try {
        await signInWithEmailAndPassword(auth, email, senha);
        // onAuthStateChanged cuida do resto (carregar perfil e navegar)
      } catch(err){
        state.loginCarregando = false;
        state.loginErro = mensagemErroFirebase(err.code);
        render();
      }
    }
  });

  app.addEventListener("keydown", (e) => {
    if((e.altKey || e.key === "Alt") && e.key.toLowerCase() === "k"){
      e.preventDefault();
      state.buscaModuloPopup = !state.buscaModuloPopup;
      if(state.buscaModuloPopup){
        state.buscaModuloComando = state.buscaModulo || "";
        render();
        setTimeout(() => document.getElementById("busca-modulo-comando-input")?.focus(), 0);
      } else {
        state.buscaModuloComando = "";
        render();
      }
      return;
    }

    if(state.buscaModuloPopup && e.key === "Escape"){
      e.preventDefault();
      state.buscaModuloPopup = false;
      state.buscaModuloComando = "";
      render();
      return;
    }

    if(!e.target) return;
    if(e.target.id === "busca-modulo-input"){
      if(e.key === "Enter"){
        e.preventDefault();
        document.querySelector(".busca-mod-item")?.click();
      } else if(e.key === "Escape"){
        state.buscaModulo = "";
        render();
      }
      return;
    }
    if(e.target.id === "busca-modulo-comando-input"){
      if(e.key === "Enter"){
        e.preventDefault();
        document.querySelector(".busca-mod-popup .busca-mod-item")?.click();
      } else if(e.key === "Escape"){
        e.preventDefault();
        state.buscaModuloPopup = false;
        state.buscaModuloComando = "";
        render();
      }
    }
  });

  app.addEventListener("input", (e) => {
    const t = e.target;
    if(t.id === "hist-chamada-conteudo"){ state.histChamada.conteudo=t.value; return; }
    if(t.id === "hist-chamada-observacao"){ state.histChamada.observacao=t.value; return; }
    if(t.id === "busca-modulo-input"){
      const cursor = t.selectionStart;
      state.buscaModulo = t.value;
      render();
      const novo = document.getElementById("busca-modulo-input");
      if(novo){ novo.focus(); novo.setSelectionRange(cursor, cursor); }
      return;
    }
    if(t.id === "busca-modulo-comando-input"){
      const cursor = t.selectionStart;
      state.buscaModuloComando = t.value;
      render();
      const novo = document.getElementById("busca-modulo-comando-input");
      if(novo){ novo.focus(); novo.setSelectionRange(cursor, cursor); }
      return;
    }
    // Aba Horários: guarda o valor sem re-renderizar, pro cursor não pular.
    if(t.dataset && t.dataset.hor){ horarios.input(t); return; }
    // Aba Suporte: guarda o texto e filtra os manuais sem re-renderizar.
    if(t.dataset && t.dataset.sup){ suporte.input(t); return; }
    // Aba Solicitações: formulário guarda o valor sem re-renderizar.
    if(t.dataset && t.dataset.sol){ solicitacoes.input(t); return; }
    // Aba Cursos e turmas: formulários guardam o valor sem re-renderizar.
    if(t.dataset && t.dataset.cur){ cursosCfg.input(t); return; }
    // Aba Avaliações: campos do boletim e comentário da avaliação institucional
    // guardam o valor sem re-renderizar, pro cursor não pular.
    if(t.dataset && t.dataset.avalCampo){
      avalAtualizarCampo(t.dataset.avalCampo, t.value);
      return;
    }
    if(t.dataset && t.dataset.avalInst){
      const alunoAval = calAlunoAtual();
      if(alunoAval && t.dataset.avalInst === "comentario") avalInstFormDe(alunoAval).comentario = t.value;
      return;
    }
    if(t.dataset && t.dataset.action === "aval-config-pergunta-texto"){
      avalConfigAtualizarPergunta(state.escolaSelecionadaId, Number(t.dataset.idx), t.value);
      return;
    }
    // Formulário de novo aviso (professor): guarda sem re-renderizar, pro cursor não pular.
    if(t.dataset && t.dataset.evCampo){
      if(state.cal.form) state.cal.form[t.dataset.evCampo] = t.value;
      return;
    }
    // Formulário de novo item do calendário da secretaria: mesma lógica.
    if(t.dataset && t.dataset.eviCampo){
      if(state.cal.formInst) state.cal.formInst[t.dataset.eviCampo] = t.value;
      return;
    }
    if(t.id === "alunos-busca"){
      const cursor = t.selectionStart;
      state.alunosBusca = t.value;
      render();
      const novo = document.getElementById("alunos-busca");
      if(novo){ novo.focus(); novo.setSelectionRange(cursor, cursor); }
      return;
    }
    if(t.id === "renovar-busca" || t.id === "novocurso-busca"){
      const cursor = t.selectionStart;
      const idCampo = t.id;
      if(idCampo === "renovar-busca") state.renovBusca = t.value; else state.novoCursoBusca = t.value;
      render();
      const novo = document.getElementById(idCampo);
      if(novo){ novo.focus(); novo.setSelectionRange(cursor, cursor); }
      return;
    }
    if(t.id === "prof-busca"){
      const cursor = t.selectionStart;
      state.profBusca = t.value;
      render();
      const novo = document.getElementById("prof-busca");
      if(novo){ novo.focus(); novo.setSelectionRange(cursor, cursor); }
      return;
    }
    if(t.id === "resp-busca"){
      const cursor = t.selectionStart;
      state.respBusca = t.value;
      render();
      const novo = document.getElementById("resp-busca");
      if(novo){ novo.focus(); novo.setSelectionRange(cursor, cursor); }
      return;
    }
    if(t.id === "gestao-acessos-busca"){
      const cursor = t.selectionStart;
      state.gestaoAcessosBusca = t.value;
      render();
      const novo = document.getElementById("gestao-acessos-busca");
      if(novo){ novo.focus(); novo.setSelectionRange(cursor, cursor); }
      return;
    }
    if(t.id === "senhas-busca"){
      const cursor = t.selectionStart;
      state.senhasLoginBusca = t.value;
      render();
      const novo = document.getElementById("senhas-busca");
      if(novo){ novo.focus(); novo.setSelectionRange(cursor, cursor); }
      return;
    }
    if(t.id === "senhas-esqueci-input"){ state.senhasLoginEsqueci = t.value; return; }
    if(t.id === "senhas-liberar-input"){ return; }
    if(t.id === "acesso-email"){ state.acessoEmail = t.value; return; }
    if(t.dataset && t.dataset.anivMsg){
      if(state.aniversarioMsgRascunho) state.aniversarioMsgRascunho[t.dataset.anivMsg] = t.value;
      return;
    }
    if(t.dataset && t.dataset.ficha){
      fichaFormAtual()[t.dataset.ficha] = t.value;
      return;
    }
    if(t.dataset && t.dataset.fichaAluno){
      const alunoDaFicha = calAlunoAtual();
      if(alunoDaFicha) alunoFichaEstado(alunoDaFicha).form[t.dataset.fichaAluno] = t.value;
      return;
    }
    if(t.dataset && t.dataset.observation){
      state.professorObservacoes[t.dataset.observation] = t.value;
      return;
    }
    if(t.dataset && t.dataset.grade){
      state.professorNotas[t.dataset.grade] = t.value;
      return;
    }
    if(t.id === "lesson-observacao"){
      state.professorConteudoObservacao = t.value;
      return;
    }
    if(t.id === "activity-name"){
      state.professorAtividadeNome = t.value;
      return;
    }
    if(t.id === "novo-conteudo-chamada"){
      state.professorConteudoNovoTexto = t.value;
      return;
    }
    if(t.id === "novo-conteudo-banco"){
      state.professorConteudosNovoTextoGerenciar = t.value;
      return;
    }
    if(t.id === "rel-cont-busca"){
      state.relCont.busca = t.value;
      const caixa = document.getElementById("rel-cont-resultados");
      if(caixa) caixa.innerHTML = relContResultadosHtml();
      return;
    }
    if(t.id === "lesson-content-busca"){
      state.professorConteudoBusca = t.value;
      const turma = professorTurmaAtual();
      const caixa = document.getElementById("lesson-content-resultados");
      if(turma && caixa) caixa.innerHTML = conteudoChamadaResultadosHtml(state.professorConteudosBanco[turma.disciplina] || []);
      return;
    }
    if(state.relCont.edit){
      if(t.id === "rel-edit-conteudo"){ state.relCont.edit.conteudoTexto = t.value; return; }
      if(t.id === "rel-edit-obs"){ state.relCont.edit.observacao = t.value; return; }
      if(t.dataset && t.dataset.relEditObsaluno !== undefined){ state.relCont.edit.obsAlunos[t.dataset.relEditObsaluno] = t.value; return; }
    }
    if(t.id === "inst-cont-novo"){ state.instConteudos.novoTexto = t.value; return; }
    if(t.id === "cont-edit-texto"){ state.contEdit.texto = t.value; return; }
    if(t.id === "new-user-name"){ state.novoUsuarioNome = t.value; return; }
    if(t.id === "new-user-email"){ state.novoUsuarioEmail = t.value; state.novoUsuarioEmailManual = true; return; }
    if(t.id === "new-user-senha"){ state.novoUsuarioSenha = t.value; return; }
    if(t.id === "new-user-turma"){ state.novoUsuarioTurma = t.value; return; }
    if(t.id === "new-user-contato"){ state.novoUsuarioContato = t.value; return; }
    if(t.id === "profile-name-input"){ state.perfilNomeInput = t.value; return; }
    if(t.id === "aluno-detalhe-nome"){ state.alunoDetalheNomeInput = t.value; return; }
    if(t.id === "aluno-detalhe-contato"){ state.alunoDetalheContatoInput = t.value; return; }
    if(t.id === "aluno-detalhe-nascimento"){ state.alunoDetalheNascimentoInput = t.value; return; }
    if(t.id === "aluno-detalhe-sexo"){ state.alunoDetalheSexoInput = t.value; return; }
    if(t.id === "resp-modal-nome"){ state.respModalNomeInput = t.value; return; }
    if(t.id === "resp-modal-contato"){ state.respModalContato = t.value; return; }
    if(t.id === "resp-modal-email"){ state.respModalEmail = t.value; return; }
    if(t.id === "aluno-resp-nome"){ state.alunoRespNome = t.value; return; }
    if(t.id === "aluno-resp-contato"){ state.alunoRespContato = t.value; return; }
    if(t.id === "aluno-sit-matricula"){ state.alunoSitMatricula = t.value; return; }
    if(t.id === "aluno-sit-data"){ state.alunoSitData = t.value; return; }
    if(t.id === "aluno-sit-motivo"){ state.alunoSitMotivo = t.value; return; }
    if(t.id === "aluno-cancel-motivo"){ state.alunoCancelMotivo = t.value; return; }
    if(t.id === "termino-curso"){ state.terminoModal.curso = t.value; return; }
    if(t.id === "termino-data"){ state.terminoModal.termino = t.value; return; }
    if(t.id === "aluno-fin-competencia"){ state.alunoFinCompetencia = t.value; return; }
    if(t.id === "aluno-fin-valor"){ state.alunoFinValor = t.value; return; }
    if(t.id === "aluno-fin-vencimento"){ state.alunoFinVencimento = t.value; return; }
    if(t.id === "aluno-fin-pix"){ state.alunoFinPix = t.value; return; }
    if(t.id === "aluno-fin-codigo-barras"){ state.alunoFinCodigoBarras = t.value; return; }
    if(t.id === "aluno-fin-link-cartao"){ state.alunoFinLinkCartao = t.value; return; }
    if(t.id === "fin-consulta-busca"){ state.finConsultaBusca = t.value; atualizarListaConsultaFin(); return; }
    if(t.id === "fin-cobranca-busca"){ state.finCobrancaBusca = t.value; atualizarResultadosBuscaFin(); return; }
    if(t.id === "fin-cobranca-competencia"){ state.finCobrancaCompetencia = t.value; return; }
    if(t.id === "fin-cobranca-valor"){ state.finCobrancaValor = t.value; return; }
    if(t.id === "fin-cobranca-vencimento"){ state.finCobrancaVencimento = t.value; return; }
    if(t.id === "fin-cobranca-pix"){ state.finCobrancaPix = t.value; return; }
    if(t.id === "fin-cobranca-codigo-barras"){ state.finCobrancaCodigoBarras = t.value; return; }
    if(t.id === "fin-cobranca-link-cartao"){ state.finCobrancaLinkCartao = t.value; return; }
    // Campos da janela "Renovar contrato": só guardam o valor (o recálculo vem no "change")
    if(t.dataset && t.dataset.renovField){
      if(t.type === "date" && t.value && !contratoDataPlausivel(t.value)) return;
      renovacaoSetCampo(state.renovacao, t.dataset.renovField, t.value);
      return;
    }
    // Campos do contrato: guardam o valor sem re-renderizar, senão o
    // cursor pula pra fora do input a cada tecla. O recálculo (parcelas,
    // término) acontece no "change", quando a pessoa sai do campo.
    if(t.dataset && t.dataset.contratoField){
      // data com ano ainda incompleto (0002, 0020...) não entra no estado
      if(t.type === "date" && t.value && !contratoDataPlausivel(t.value)) return;
      state.contrato[t.dataset.contratoField] = t.value;
      return;
    }
    if(t.dataset && t.dataset.respExtra){
      const alvo = t.dataset.escopo === "import"
        ? state.importContratosItens[Number(t.dataset.row)]?.contrato : state.contrato;
      const extra = alvo?.respsExtras?.[Number(t.dataset.idx)];
      if(extra){
        extra[t.dataset.respExtra] = t.value;
        if(t.dataset.respExtra === "nome") extra.email = "";  // nome mudou: login antigo não serve
      }
      if(t.dataset.importante) t.classList.toggle("is-faltando", !String(t.value).trim());
      return;
    }
    if(t.dataset && t.dataset.importCampo){
      const i = Number(t.dataset.row);
      const item = state.importContratosItens[i];
      const dataParcial = t.type === "date" && t.value && !contratoDataPlausivel(t.value);
      if(item && !dataParcial){
        const campoImp = t.dataset.importCampo;
        item.contrato[campoImp] = t.value;
        // quem digita um responsável quer que ele seja cadastrado
        if(campoImp === "respNome") item.contrato.semResponsavel = !t.value.trim();
        // bloco "Documentos, datas e valores": mantém aberto e recalcula as parcelas
        if(["alunoCpf","alunoRg","respCpf","respRg","dataInicio","dataTermino","primeiroVencimento","valorCurso","valorMaterial","numParcelas","primeiraParcelaPaga","primeiraParcelaMes","primeiraParcelaData"].includes(campoImp)){
          item.editouDetalhes = true;
          if(["dataInicio","valorCurso","valorMaterial","numParcelas"].includes(campoImp)){
            // a data de término lida do PDF só é recalculada se a data de início mudou
            const terminoLido = item.contrato.dataTermino;
            contratoRecalcular(item.contrato);
            if(campoImp !== "dataInicio" && terminoLido) item.contrato.dataTermino = terminoLido;
          }
        }
      }
      // tira (ou volta) o realce do campo na hora, sem redesenhar a tela
      if(t.dataset.importante) t.classList.toggle("is-faltando", !String(t.value).trim());
      return;
    }
    if(t.id === "nova-turma-nome"){ state.novaTurmaNome = t.value; return; }
    if(t.id === "nova-turma-horario"){ state.novaTurmaHorario = t.value; return; }
    if(t.id === "nova-turma-sala"){ state.novaTurmaSala = t.value; return; }
    if(t.id === "cert-form-livro"){ state.certFormLivro = t.value; return; }
    if(t.id === "cert-form-ano"){ state.certFormAno = t.value; return; }
    if(t.id === "cert-form-link"){ state.certFormLink = t.value; return; }
  });

  app.addEventListener("change", async (e) => {
    const t = e.target;
    if(t.dataset && t.dataset.hor){ horarios.change(t); return; }
    if(t.id === "aval-inst-periodo"){
      state.aval.periodo = t.value;
      render();
      carregarResultadosInstitucionais(state.escolaSelecionadaId, true);
      return;
    }
    if(t.dataset && t.dataset.evCampo){
      const f = state.cal.form;
      if(!f) return;
      const campo = t.dataset.evCampo;
      f[campo] = t.value;
      // trocar turma ou "enviar para" muda a lista de alunos do formulário
      if(campo === "turmaId" || campo === "alvo"){
        f.alunoNome = "";
        render();
      }
      return;
    }
    if(t.dataset && t.dataset.eviCampo){
      const f = state.cal.formInst;
      if(!f) return;
      f[t.dataset.eviCampo] = t.value;
      return;
    }
    if(t.id === "aniversario-mes"){
      state.aniversarioMes = t.value;
      render();
      return;
    }
    if(t.id === "aluno-turma-select"){
      state.alunoTurmaSelecionada = t.value;
      return;
    }
    if(t.id === "aluno-sit-situacao"){
      state.alunoSitSituacao = t.value;
      if(t.value !== "ativo" && !state.alunoSitData) state.alunoSitData = dataDeHojeISO();
      render();
      return;
    }
    if(t.id === "aluno-fin-forma"){
      state.alunoFinForma = t.value;
      render();
      return;
    }
    if(t.id === "fin-cobranca-forma"){
      state.finCobrancaForma = t.value;
      render();
      return;
    }
    if(t.id === "aluno-fin-pix-tipo"){
      state.alunoFinPixTipo = t.value;
      render();
      return;
    }
    if(t.id === "fin-cobranca-pix-tipo"){
      state.finCobrancaPixTipo = t.value;
      render();
      return;
    }
    if(t.id === "inst-cont-prof-select"){
      state.instConteudos.disciplina = "";
      state.contEdit = { escopo: "", id: null, texto: "", salvando: false };
      carregarConteudosInst(t.value);
      return;
    }
    if(t.id === "inst-cont-disc-select"){
      state.instConteudos.disciplina = t.value;
      state.contEdit = { escopo: "", id: null, texto: "", salvando: false };
      render();
      return;
    }
    if(t.id === "conteudo-disciplina-select"){
      state.professorConteudosDisciplinaSelecionada = t.value;
      render();
      return;
    }
    if(t.dataset && t.dataset.alunoFinBoleto){
      const arq = t.files && t.files[0];
      t.value = "";
      if(!arq) return;
      if(arq.size > BOLETO_PDF_TAMANHO_MAX){
        state.alunoFinErro = `Esse PDF tem mais de ${Math.round(BOLETO_PDF_TAMANHO_MAX / 1024)}KB. Se for um carnê com vários boletos, use Financeiro > Carnê. Se não, comprima o arquivo e tente de novo.`;
        render();
        return;
      }
      state.alunoFinErro = "";
      state.alunoFinBoletoLendo = true;
      render();
      try {
        const dados = await lerArquivoComoDataUrl(arq);
        state.alunoFinBoletoArquivo = { nome: arq.name, dados };
        const lido = await lerDadosDoBoletoPdf(arq).catch(() => null);
        aplicarDadosDoBoleto("aluno-fin", lido);
      } catch(err){
        state.alunoFinErro = "Não consegui ler esse PDF. Tente outro arquivo.";
      } finally {
        state.alunoFinBoletoLendo = false;
        render();
      }
      return;
    }
    if(t.dataset && t.dataset.finCarnePix !== undefined){
      const i = Number(t.dataset.finCarnePix);
      const item = (state.finCarneBoletos || [])[i];
      const texto = t.value.trim();
      if(item && texto){
        const pix = acharPixNoTexto(texto);
        if(pix){
          item.pix = pix;
          state.finCarneErro = "";
        } else {
          state.finCarneErro = `O Pix da parcela ${i + 1} não parece válido (confira se copiou o código inteiro).`;
        }
        render();
      }
      return;
    }

    if(t.dataset && t.dataset.finCarnePdf){
      const arq = t.files && t.files[0];
      t.value = "";
      if(!arq) return;
      state.finCarneErro = "";
      state.finCarneMensagem = "";
      state.finCarneBoletos = null;
      state.finCarneArquivo = null;
      state.finCarneAvisos = [];
      const ehPdf = arq.type === "application/pdf" || /\.pdf$/i.test(arq.name || "");
      if(!ehPdf){
        state.finCarneErro = `"${arq.name}" não é um PDF.`;
        render();
        return;
      }
      if(arq.size > BOLETO_ARQ_TAMANHO_MAX){
        state.finCarneErro = `"${arq.name}" tem ${tamanhoLegivel(arq.size)} e o limite é ${tamanhoLegivel(BOLETO_ARQ_TAMANHO_MAX)}.`;
        render();
        return;
      }
      state.finCarneLendo = true;
      state.finCarneProgresso = "Lendo o carnê…";
      render();
      try {
        const { boletos, avisos } = await lerCarnePdf(arq, (p, tot, tentativa) => {
          state.finCarneProgresso = `Lendo a página ${p} de ${tot}${tentativa ? " (nova tentativa para achar os QR Codes)" : ""}…`;
          render();
        });
        if(boletos.length){
          state.finCarneArquivo = arq;
          state.finCarneBoletos = boletos;
          state.finCarneAvisos = avisos;
        } else {
          state.finCarneErro = avisos[0] || "Não achei boletos nesse PDF.";
        }
      } catch(err){
        console.error("Erro ao ler o carnê:", err);
        state.finCarneErro = "Não consegui ler esse PDF. Tente outro arquivo.";
      } finally {
        state.finCarneLendo = false;
        state.finCarneProgresso = "";
        render();
      }
      return;
    }
    if(t.dataset && t.dataset.finCobrancaBoleto){
      const arq = t.files && t.files[0];
      t.value = "";
      if(!arq) return;
      if(arq.size > BOLETO_PDF_TAMANHO_MAX){
        state.finCobrancaErro = `Esse PDF tem mais de ${Math.round(BOLETO_PDF_TAMANHO_MAX / 1024)}KB. Se for um carnê com vários boletos, use a aba "Carnê" aqui do Financeiro. Se não, comprima o arquivo e tente de novo.`;
        render();
        return;
      }
      state.finCobrancaErro = "";
      state.finCobrancaBoletoLendo = true;
      render();
      try {
        const dados = await lerArquivoComoDataUrl(arq);
        state.finCobrancaBoletoArquivo = { nome: arq.name, dados };
        const lido = await lerDadosDoBoletoPdf(arq).catch(() => null);
        aplicarDadosDoBoleto("fin-cobranca", lido);
      } catch(err){
        state.finCobrancaErro = "Não consegui ler esse PDF. Tente outro arquivo.";
      } finally {
        state.finCobrancaBoletoLendo = false;
        render();
      }
      return;
    }
    if(t.id === "contrato-up-status"){
      state.contratoUpStatus = t.value === "assinado" ? "assinado" : "pendente";
      return;
    }
    if(t.dataset && t.dataset.contratoAnexo){
      const arquivos = Array.from(t.files || []);
      const alunoAnexo = (state.instAlunos || []).find(a => a.id === t.dataset.contratoAnexo);
      t.value = "";
      if(alunoAnexo && arquivos.length) await anexarContratosDoAluno(alunoAnexo, arquivos);
      return;
    }
    if(t.dataset && t.dataset.contratoEnvio){
      const arq = t.files && t.files[0];
      if(arq) state.contratoArquivosEnvio[t.dataset.contratoEnvio] = arq;
      t.value = "";
      render();
      return;
    }
    if(t.id === "import-contratos-pdf-files"){
      const arquivos = Array.from(t.files || []);
      t.value = "";  // permite escolher o mesmo arquivo de novo, se precisar
      if(arquivos.length) enfileirarLeituraContratos(arquivos);
      return;
    }
    if(t.dataset && t.dataset.importCampo === "curso" && t.tagName === "SELECT"){
      const i = Number(t.dataset.row);
      const item = state.importContratosItens[i];
      if(item){
        item.contrato.curso = t.value;
        // curso decide se o aluno ganha login (Recreação não ganha) —
        // reajusta o padrão da caixinha, mas só se a secretaria ainda
        // não tiver mexido nela manualmente pra este item
        item.criarAcesso = contratoPrecisaLoginAluno(item.contrato);
      }
      render();
      return;
    }
    if(t.dataset && t.dataset.importCampo === "cnpj" && t.tagName === "SELECT"){
      const i = Number(t.dataset.row);
      const item = state.importContratosItens[i];
      if(item) contratoAplicarEmpresa(item.contrato, t.value);
      render();
      return;
    }
    if(t.id === "import-turmas-pdf-file"){
      const file = t.files && t.files[0];
      if(!file) return;
      state.importTurmasArquivoNome = file.name;
      state.importTurmasLendoPdf = true;
      state.importTurmasErro = "";
      state.importTurmasPreview = null;
      state.importTurmasResultado = null;
      render();
      try {
        const texto = await extrairTextoDoPdf(file);
        analisarTextoImportado(texto);
      } catch(err){
        console.error("Erro ao ler PDF:", err);
        state.importTurmasErro = err?.message === "pdfjs-nao-carregado"
          ? "A biblioteca de leitura de PDF não carregou (conexão com cdnjs.cloudflare.com bloqueada?). Tente de novo em alguns instantes."
          : "Não consegui ler esse PDF automaticamente (pode ser uma imagem escaneada, sem texto de verdade). Tente exportar a lista novamente em um PDF com texto selecionável, ou crie as turmas manualmente pelo botão \"Criar turma\".";
      } finally {
        state.importTurmasLendoPdf = false;
        render();
      }
      return;
    }
    if(t.dataset && t.dataset.importField){
      const i = Number(t.dataset.row);
      if(state.importTurmasPreview && state.importTurmasPreview[i]){
        state.importTurmasPreview[i][t.dataset.importField] = t.value;
      }
      return;
    }
    // --- Contrato ---
    if(t.dataset && t.dataset.contratoSelect){
      const campo = t.dataset.contratoSelect;
      const c = state.contrato;
      if(campo === "cnpj"){
        contratoAplicarEmpresa(c, t.value);
      } else if(campo === "alunoCadastrado"){
        // atalho: puxa o nome de um aluno já cadastrado na unidade
        if(t.value) c.alunoNome = t.value;
      } else if(campo === "aluno2Cadastrado"){
        // mesmo atalho, para o segundo aluno
        if(t.value){ c.aluno2Nome = t.value; c.emailAluno2 = ""; }
      } else {
        c[campo] = t.value;
      }
      if(campo === "duracao") contratoRecalcular(c, { forcarParcelas: true });
      else contratoRecalcular(c);
      // o curso decide se o aluno recebe login (Recreação não recebe)
      if(campo === "curso" || campo === "alunoCadastrado" || campo === "aluno2Cadastrado") contratoSugerirAcessos(c, emailsUsadosDaUnidade());
      c.erro = "";
      render();
      return;
    }
    if(t.dataset && t.dataset.respExtra){
      const alvo = t.dataset.escopo === "import"
        ? state.importContratosItens[Number(t.dataset.row)]?.contrato : state.contrato;
      const extra = alvo?.respsExtras?.[Number(t.dataset.idx)];
      if(extra) extra[t.dataset.respExtra] = t.value;
      // nome novo: sugere login e senha (não redesenha, pra não tirar o cursor do campo)
      if(alvo && t.dataset.respExtra === "nome"){
        if(extra) extra.email = "";
        contratoSugerirAcessos(alvo, emailsUsadosDaUnidade());
      }
      return;
    }
    if(t.dataset && t.dataset.renovPick){
      if(t.value) abrirRenovacaoDoAluno(t.value, "", "6");
      return;
    }
    if(t.dataset && t.dataset.renovField){
      if(t.type === "date" && t.value && !contratoDataPlausivel(t.value)) return;
      const r = state.renovacao;
      if(t.dataset.renovField === "matriculaId"){
        // trocou o contrato: puxa curso e término dele (ou limpa pra informar na mão)
        const o = (r.opcoes || []).find(x => x.id === t.value);
        r.matriculaId = o ? o.id : "";
        r.curso = o ? o.curso : "";
        r.terminoAtual = o ? o.termino : "";
        r.vencEditado = false;
        renovacaoRecalcular(r, "terminoAtual");
        r.erro = "";
        r.baseCarregada = false;
        render();
        carregarBaseRenovacao();   // o contrato anterior pode ser de outro curso
        return;
      }
      const origemRenov = renovacaoSetCampo(r, t.dataset.renovField, t.value);
      if(origemRenov) renovacaoRecalcular(r, origemRenov);
      r.erro = "";
      if(t.type === "date" && document.activeElement === t){
        t.addEventListener("blur", () => setTimeout(renderPreservandoFoco, 0), { once: true });
      } else {
        renderPreservandoFoco();
      }
      return;
    }
    if(t.dataset && t.dataset.contratoField){
      // Campo de data: o navegador dispara "change" a cada dígito do ano
      // (0002, 0020, 0202, 2026...). Ignora anos incompletos/absurdos pra
      // não gravar data errada nem redesenhar a tela no meio da digitação.
      if(t.type === "date" && t.value && !contratoDataPlausivel(t.value)) return;
      state.contrato[t.dataset.contratoField] = t.value;
      const recalcula = ["dataInicio","duracaoCustom","valorCurso","valorMaterial","numParcelas","qtdParcelasIniciais","descontoVista"];
      // nome mudou: o login antigo não serve mais, refaz do zero
      const sugereAcesso = ["alunoNome","aluno2Nome","respNome"];
      if(t.dataset.contratoField === "alunoNome") state.contrato.emailAluno = "";
      if(t.dataset.contratoField === "aluno2Nome") state.contrato.emailAluno2 = "";
      if(t.dataset.contratoField === "respNome") state.contrato.emailResp = "";
      if(recalcula.includes(t.dataset.contratoField)){
        contratoRecalcular(state.contrato);
        // Se ainda está digitando na data, só redesenha ao sair do campo
        // (e devolve o foco pro campo que a pessoa clicou em seguida).
        if(t.type === "date" && document.activeElement === t){
          t.addEventListener("blur", () => setTimeout(renderPreservandoFoco, 0), { once: true });
        } else {
          render();
        }
      } else if(sugereAcesso.includes(t.dataset.contratoField)){
        contratoSugerirAcessos(state.contrato, emailsUsadosDaUnidade());
        render();
      }
      return;
    }
    if(t.id === "nova-turma-disciplina"){ state.novaTurmaDisciplina = t.value; return; }
    if(t.id === "transf-professor" && state.transfTurma){ state.transfTurma.novoProfessorId = t.value; state.transfTurma.erro = ""; return; }
    if(t.id === "transf-data" && state.transfTurma){ state.transfTurma.aPartirDe = t.value; return; }
    if(t.id === "turma-modal-professor"){
      const id = t.value;
      const professor = (state.gestaoProfessores || []).find(p => p.id === id);
      state.profTurmasModalId = id || null;
      state.profTurmasModalNome = professor ? professor.nome : "";
      state.profTurmasModalTurmas = null;
      state.profTurmasModalErro = "";
      state.profTurmasModalMensagem = "";
      state.novaTurmaNome = "";
      state.novaTurmaDisciplina = "";
      state.novaTurmaHorario = "";
      state.novaTurmaSala = "";
      state.novaTurmaAlunos = [];
      render();
      if(id) carregarTurmasDoProfessorGestao(id);
      return;
    }
    if(t.id === "new-user-name"){
      state.novoUsuarioNome = t.value;
      sugerirAcessoNovoUsuario();
      const campoEmail = document.getElementById("new-user-email");
      const campoSenha = document.getElementById("new-user-senha");
      if(campoEmail) campoEmail.value = state.novoUsuarioEmail || "";
      if(campoSenha) campoSenha.value = state.novoUsuarioSenha || "";
      garantirPessoasDaUnidade();
      return;
    }
    if(t.id === "new-user-turma"){
      state.novoUsuarioTurma = t.value;
      // Recreação não tem login do aluno: redesenha pra esconder/mostrar e-mail e senha.
      if(ehTurmaDeRecreacao(t.value)){ state.novoUsuarioEmail = ""; state.novoUsuarioSenha = ""; state.novoUsuarioEmailManual = false; }
      else sugerirAcessoNovoUsuario();
      render();
      return;
    }
    if(t.id === "new-user-sexo"){ state.novoUsuarioSexo = t.value; return; }
    if(t.id === "new-user-parentesco"){ state.novoUsuarioParentesco = t.value; return; }
    if(t.id === "aluno-resp-parentesco"){ state.alunoRespParentesco = t.value; return; }
    if(t.id === "resp-modal-parentesco"){ state.respModalParentesco = t.value; return; }
    if(t.id === "edit-professor-sexo"){ state.editProfessorSexo = t.value; return; }
    if(t.id === "new-user-role"){
      await mudarPapelNovoUsuario(t.value);
    }
  });

  app.addEventListener("click", async (e) => {
    const el = e.target.closest("[data-action]");
    if(!el) return;
    const action = el.dataset.action;

    // Aba Horários: todas as ações começam com "hor-" (ver horarios.js)
    if(action.startsWith("hor-")){
      await horarios.click(el);
      return;
    }
    // Aba Solicitações: ações começam com "sol-" (ver solicitacoes.js)
    if(action.startsWith("sol-")){
      solicitacoes.click(el);
      return;
    }
    // Aba Cursos e turmas: ações começam com "cur-" (ver cursos.js)
    if(action.startsWith("cur-")){
      cursosCfg.click(el);
      return;
    }
    // Aba Início: ações começam com "ini-" (ver inicio.js)
    if(action.startsWith("ini-")){
      inicio.click(el);
      return;
    }
    // Aba Suporte: ações começam com "sup-" (ver suporte.js)
    if(action.startsWith("sup-")){
      suporte.click(el);
      return;
    }
    // Painel do desenvolvedor: ações começam com "dev-" (ver dev.js)
    if(action.startsWith("dev-")){
      await dev.click(el);
      return;
    }
    // Transferência de turma entre professores (secretaria): ações "transf-"
    if(action.startsWith("transf-")){
      const T = state.transfTurma;
      if(action === "transf-abrir"){
        const ids = String(el.dataset.ids || el.dataset.id || "").split(",").filter(Boolean);
        abrirTransferenciaDeTurmas(ids, el.dataset.origem || "");
        return;
      }
      if(!T) return;
      if(action === "transf-fechar"){ if(!T.salvando){ state.transfTurma = null; render(); } return; }
      if(action === "transf-levar"){ T.levar = el.value === "todas" ? "todas" : "a-partir"; const d = document.getElementById("transf-data"); if(d) T.aPartirDe = d.value; render(); return; }
      if(action === "transf-confirmar"){ await confirmarTransferenciaDeTurmas(); return; }
      return;
    }

    switch(action){
      case "logout":
        if(importContratosOcupado() && !confirm("Ainda há contratos sendo lidos ou importados. Se sair agora, isso será interrompido. Sair mesmo assim?")) break;
        importContratosResetar();
        suporte.resetar();
        edubug.resetar();
        solicitacoes.resetar();
        cursosCfg.resetar();
        state.mobileMenuOpen = false;
        await signOut(auth);
        break;

      case "select-escola":
        if(el.dataset.escola !== state.escolaSelecionadaId){
          if(importContratosOcupado()){
            alert("Ainda há contratos sendo lidos ou importados nesta unidade. Espere terminar antes de trocar de unidade.");
            break;
          }
          importContratosResetar();  // a lista de contratos lidos é desta unidade
        }
        state.escolaSelecionadaId = el.dataset.escola;
        state.instTab = "inicio";
        state.instAlunos = null;
        state.instAlunosEscolaId = null;
        state.instTurmas = null;
        state.instTurmasEscolaId = null;
        state.instFrequencia = null;
        state.instFrequenciaEscolaId = null;
        state.aval = avalNovoEstado();
        state.screen = "instituicao";
        render();
        carregarTurmasDaInstituicao(state.escolaSelecionadaId);
        inicio.aoAbrir();
        break;

      case "avisos-popup-fechar":
        gravarAvisosVistos(state.avisosPopup.itens.map(e => e.id));
        state.avisosPopup.aberto = false;
        state.avisosPopup.itens = [];
        render();
        break;

      case "open-escola-picker":
        state.mobileMenuOpen = false;
        state.screen = "escola-picker";
        render();
        break;

      case "cancel-escola-picker":
        state.screen = "instituicao";
        render();
        break;

      case "set-aluno-tab":
        state.alunoTab = el.dataset.key;
        state.alunoFicha.erro = ""; state.alunoFicha.mensagem = "";
        state.cal.diaAberto = null;
        render();
        if(state.alunoTab === "calendario") carregarCalendarioDoAluno(state.data.aluno);
        else if(state.alunoTab === "notas") carregarBoletimDoAluno(state.data.aluno);
        else if(state.alunoTab === "certificados") carregarCertificadosDoAluno(state.data.aluno);
        else if(state.alunoTab === "aval"){ state.aval.instOk = false; state.aval.instErro = ""; carregarAvaliacoesDoAluno(state.data.aluno); }
        break;
      case "set-familia-tab":
        state.familiaTab = el.dataset.key;
        state.alunoFicha.erro = ""; state.alunoFicha.mensagem = "";
        state.cal.diaAberto = null;
        render();
        if(state.familiaTab === "calendario") carregarCalendarioDoAluno(calAlunoAtual());
        else if(state.familiaTab === "notas") carregarBoletimDoAluno(calAlunoAtual());
        else if(state.familiaTab === "certificados") carregarCertificadosDoAluno(calAlunoAtual());
        else if(state.familiaTab === "aval"){ state.aval.instOk = false; state.aval.instErro = ""; carregarAvaliacoesDoAluno(calAlunoAtual()); }
        else if(state.familiaTab === "contratos") carregarContratosDoAluno(state.familiaStudentId);
        break;
      case "switch-student":
        state.familiaStudentId = el.dataset.id;
        state.cal.diaAberto = null;
        render();
        if(state.familiaTab === "calendario") carregarCalendarioDoAluno(calAlunoAtual());
        else if(state.familiaTab === "notas") carregarBoletimDoAluno(calAlunoAtual());
        else if(state.familiaTab === "certificados") carregarCertificadosDoAluno(calAlunoAtual());
        else if(state.familiaTab === "aval"){ state.aval.instOk = false; state.aval.instErro = ""; carregarAvaliacoesDoAluno(calAlunoAtual()); }
        else if(state.familiaTab === "contratos") carregarContratosDoAluno(state.familiaStudentId);
        break;
      case "busca-limpar":
        state.buscaModulo = "";
        render();
        break;

      case "busca-comando-limpar":
        state.buscaModuloComando = "";
        render();
        break;

      case "busca-popup-open":
        state.buscaModuloPopup = true;
        state.buscaModuloComando = state.buscaModulo || "";
        render();
        setTimeout(() => document.getElementById("busca-modulo-comando-input")?.focus(), 0);
        break;

      case "busca-popup-fechar":
        state.buscaModuloPopup = false;
        state.buscaModuloComando = "";
        render();
        break;

      case "busca-ir": {
        const abaDestino = el.dataset.tab;
        const subDestino = el.dataset.sub || "";
        const acaoAba = state.screen === "professor" ? "set-professor-tab" : "set-inst-tab";
        state.buscaModulo = "";
        const botaoNav = document.querySelector(`.sidebar-nav [data-action="${acaoAba}"][data-key="${abaDestino}"]`);
        if(botaoNav) botaoNav.click();   // reaproveita a troca de aba normal (carrega os dados da aba)
        else {
          if(state.screen === "professor") state.professorTab = abaDestino; else state.instTab = abaDestino;
          render();
        }
        if(subDestino && abaDestino === "gestao"){
          state.gestaoSubTab = subDestino;
          render();
          if(subDestino === "acessos") garantirPessoasDaUnidade();
        }
        window.scrollTo({ top: 0, behavior: "smooth" });
        break;
      }

      case "set-inst-tab":
        state.instTab = el.dataset.key;
        state.cal.diaAberto = null;
        if(state.instTab === "perfil"){
          state.perfilSubTab = "dados";
          state.fichaForm = null; state.fichaErro = ""; state.fichaMensagem = "";
        }
        render();
        if(state.instTab === "inicio") inicio.aoAbrir();
        if(state.instTab === "aval") avalAbrirNaInstituicao();
        if(state.instTab === "horarios") horarios.aoAbrir();
        if(state.instTab === "histchamadas"){
          horarios.aoAbrir();
          if((state.instTurmas===null||state.instTurmasEscolaId!==state.escolaSelecionadaId)&&!state.instTurmasCarregando) carregarTurmasDaInstituicao(state.escolaSelecionadaId);
          if((state.gestaoProfessores===null||state.gestaoEquipeEscolaId!==state.escolaSelecionadaId)&&!state.gestaoEquipeCarregando) carregarEquipeDaEscola(state.escolaSelecionadaId);
        }
        if(state.instTab === "relatorio"){
          horarios.aoAbrir();   // turmas, professores, remarcações e dias sem aula
          carregarRelatorioDoDia(state.escolaSelecionadaId, state.relDia.data || dataDeHojeISO());
        }
        if(state.instTab === "dev") dev.aoAbrir();
        if(state.instTab === "conteudos"){ state.contSubTab = "lista"; abrirRelatorioConteudos(); abrirConteudosInst(); }
        if(state.instTab === "relconteudos"){ abrirRelatorioConteudos(); if(state.gestaoProfessores === null && !state.gestaoEquipeCarregando) carregarEquipeDaEscola(state.escolaSelecionadaId); }
        if(state.instTab === "turmas" && state.escolaSelecionadaId
          && (state.instTurmas === null || state.instTurmasEscolaId !== state.escolaSelecionadaId)
          && !state.instTurmasCarregando){
          carregarTurmasDaInstituicao(state.escolaSelecionadaId);
        }
        if(state.instTab === "estatisticas" && state.escolaSelecionadaId){
          if((state.instTurmas === null || state.instTurmasEscolaId !== state.escolaSelecionadaId) && !state.instTurmasCarregando){
            carregarTurmasDaInstituicao(state.escolaSelecionadaId);
          }
          if((state.instFrequencia === null || state.instFrequenciaEscolaId !== state.escolaSelecionadaId) && !state.instFrequenciaCarregando){
            carregarFrequenciaDaInstituicao(state.escolaSelecionadaId);
          }
        }
        if((state.instTab === "alunos" || state.instTab === "financeiro" || state.instTab === "estatisticas") && state.escolaSelecionadaId
          && (state.instAlunos === null || state.instAlunosEscolaId !== state.escolaSelecionadaId)
          && !state.instAlunosCarregando){
          carregarAlunosDaInstituicao(state.escolaSelecionadaId);
        }
        if(state.instTab === "certificados" && state.escolaSelecionadaId
          && (state.instTurmas === null || state.instTurmasEscolaId !== state.escolaSelecionadaId)
          && !state.instTurmasCarregando){
          carregarTurmasDaInstituicao(state.escolaSelecionadaId);
        }
        if(state.instTab === "calendario" && state.escolaSelecionadaId){
          carregarEventosDaInstituicao(state.escolaSelecionadaId);
          // precisa da lista de alunos e professores da unidade pra saber
          // quem marcar como destinatário quando a secretaria salvar um item
          garantirPessoasDaUnidade();
        }
        if(state.instTab === "gestao"){
          garantirPessoasDaUnidade();
        }
        if(state.instTab === "senhas"){
          garantirPessoasDaUnidade();
          if(!credenciaisCarregadas()) carregarCredenciais(state.escolaSelecionadaId);
        }
        // contratos precisa dos alunos (pendentes de assinatura, nomes já
        // cadastrados) e das turmas (seletor de turma)
        if(state.instTab === "contratos"){
          garantirPessoasDaUnidade();
          carregarContratosDaEscola(state.escolaSelecionadaId);
          carregarContratosGerados(state.escolaSelecionadaId);
        }
        // aniversários precisa dos alunos (data de nascimento) e dos
        // responsáveis (pra quem tem WhatsApp quando o aluno não tem)
        if(state.instTab === "aniversarios"){
          garantirPessoasDaUnidade();
        }
        if(state.instTab === "solicitacoes") solicitacoes.aoAbrir();
        if(state.instTab === "cursos") cursosCfg.aoAbrir();   // carrega as turmas da unidade
        if((state.instTab === "professores" || state.instTab === "responsaveis") && state.escolaSelecionadaId
          && (state.gestaoProfessores === null || state.gestaoEquipeEscolaId !== state.escolaSelecionadaId)
          && !state.gestaoEquipeCarregando){
          carregarEquipeDaEscola(state.escolaSelecionadaId);
        }
        break;
      case "set-gestao-subtab":
        state.gestaoSubTab = el.dataset.key;
        render();
        if(state.gestaoSubTab === "acessos") garantirPessoasDaUnidade();
        break;

      case "set-fin-subtab":
        state.finSubTab = el.dataset.key;
        if(state.finSubTab === "carne"){
          resetarFormCobrancaFin();
          state.finCobrancaAlunoId = "";
          state.finCobrancaBusca = "";
        }
        if(state.finSubTab === "lancar"){
          // limpa o formulário toda vez que entra na sub-aba, como fazia
          // o antigo botão "Lançar cobrança" ao abrir.
          state.finCobrancaAlunoId = "";
          state.finCobrancaBusca = "";
          state.finCobrancaCompetencia = competenciaAtual();
          state.finCobrancaValor = "";
          state.finCobrancaVencimento = "";
          state.finCobrancaForma = "boleto";
          state.finCobrancaPixTipo = "copiaCola";
          state.finCobrancaBoletoComPix = false;
          state.finCobrancaLinkCartao = "";
          state.finCobrancaPix = "";
          state.finCobrancaCodigoBarras = "";
          state.finCobrancaBoletoArquivo = null;
          state.finCobrancaErro = "";
          state.finCobrancaMensagem = "";
        }
        render();
        break;

      case "fin-lancar-para": {
        resetarFormCobrancaFin();
        state.finCobrancaAlunoId = el.dataset.id || "";
        state.finSubTab = "lancar";
        render();
        break;
      }

      case "marcar-cobranca-paga": {
        const aluno = (state.instAlunos || []).find(a => a.id === el.dataset.alunoId);
        const mensId = el.dataset.mensId;
        const atual = aluno && (aluno.financeiro.mensalidades || []).find(m => m.id === mensId);
        if(!atual || atual.status === "pago" || state.finStatusSalvandoId) break;
        state.finStatusSalvandoId = mensId;
        state.finStatusErro = "";
        render();
        try {
          const mensalidades = (aluno.financeiro.mensalidades || []).map(m =>
            m.id === mensId ? { ...m, status: "pago", dataPagamento: dataDeHojeISO() } : m);
          await updateDoc(doc(db, "alunos", aluno.id), { "financeiro.mensalidades": mensalidades });
          aluno.financeiro.mensalidades = mensalidades;
        } catch(err){
          state.finStatusErro = "Não foi possível marcar a cobrança como paga agora. Tente de novo.";
        } finally {
          state.finStatusSalvandoId = "";
          render();
        }
        break;
      }

      case "escolher-fin-aluno":
        state.finCobrancaAlunoId = el.dataset.id;
        state.finCobrancaBusca = "";
        state.finCobrancaErro = "";
        state.finCobrancaMensagem = "";
        render();
        break;

      case "trocar-fin-aluno":
        state.finCobrancaAlunoId = "";
        render();
        break;

      case "toggle-fin-cobranca-boleto-pix":
        state.finCobrancaBoletoComPix = !state.finCobrancaBoletoComPix;
        render();
        break;

      case "toggle-aluno-fin-boleto-pix":
        state.alunoFinBoletoComPix = !state.alunoFinBoletoComPix;
        render();
        break;

      case "set-acessos-grupo":
        state.gestaoAcessosGrupo = el.dataset.key;
        state.geracaoLoteConfirmando = false;
        state.acessoEnvioErro = "";
        render();
        break;

      case "atualizar-status-acessos":
        carregarStatusAcessos();
        break;

      case "preparar-envio-acesso": {
        const tipo = el.dataset.tipo;
        const id = el.dataset.id;
        const lista = tipo === "aluno" ? state.instAlunos : state.gestaoResponsaveis;
        const ref = (lista || []).find(x => x.id === id);
        state.acessoEnvioErro = "";
        if(!ref || !ref.uid) break;
        if(!ref.email){
          state.acessoEnvioErro = `${ref.nome} está sem e-mail de acesso no cadastro. Abra a pessoa, confira o login e tente de novo.`;
          render();
          break;
        }
        state.acessoPreparandoId = id;
        render();
        try {
          // se a senha já está guardada em "Senhas e login", reenvia a mesma
          let senha = (await credencialDoUid(ref.uid))?.senha || "";
          if(!senha){
            senha = senhaProvisoria();
            await definirSenhaDeOutroUsuario(ref.uid, senha);
            await guardarCredencial({ uid: ref.uid, tipo, nome: ref.nome, email: ref.email, senha, escolaId: state.escolaSelecionadaId, docId: ref.id });
          }
          const nomesAlunos = tipo === "responsavel"
            ? (state.instAlunos || []).filter(a => (ref.alunosIds || []).includes(a.id)).map(a => a.nome).join(" e ")
            : "";
          state.acessoGerado = {
            role: tipo, tipo, docId: ref.id, nome: ref.nome,
            email: ref.email, senha, contato: ref.contato || "",
            nomeAluno: nomesAlunos,
            titulo: `Acesso de ${ref.nome} pronto para enviar`,
          };
        } catch(err){
          state.acessoEnvioErro = mensagemErroAdmin(err);
        } finally {
          state.acessoPreparandoId = null;
          render();
        }
        break;
      }

      case "ver-sem-login":
        state.gestaoSubTab = "acessos";
        state.gestaoAcessosGrupo = "semlogin";
        state.gestaoAcessosBusca = "";
        state.geracaoLoteConfirmando = false;
        render();
        garantirPessoasDaUnidade();
        break;

      case "gerar-senha-acesso": {
        const campo = document.getElementById("acesso-nova-senha");
        const nova = senhaProvisoria();
        if(campo) campo.value = nova;
        if(!state.acessoUid) state.acessoSenhaSugerida = nova;
        break;
      }

      case "gerar-login-e-senha-acesso": {
        const dominio = state.acessoTipo === "aluno" ? DOMINIO_ALUNO : DOMINIO_RESPONSAVEL;
        const usados = emailsUsadosDaUnidade();
        const atual = (document.getElementById("acesso-email")?.value || "").trim();
        if(atual) usados.push(atual);
        state.acessoEmail = escolherEmailLivre(state.acessoNome, dominio, usados);
        state.acessoSenhaSugerida = senhaProvisoria();
        render();
        break;
      }

      case "gerar-logins-lote":
        state.geracaoLoteConfirmando = true;
        state.geracaoLoteResultado = null;
        render();
        break;

      case "cancelar-gerar-logins-lote":
        state.geracaoLoteConfirmando = false;
        render();
        break;

      case "fechar-resultado-lote":
        state.geracaoLoteResultado = null;
        render();
        break;

      case "copiar-logins-lote": {
        const res = state.geracaoLoteResultado;
        if(!res) break;
        const texto = res.criados.map(c => `${c.nome} (${c.tipo === "aluno" ? "aluno" : "responsável"})\nLogin: ${c.email}\nSenha: ${c.senha}`).join("\n\n");
        try {
          await navigator.clipboard.writeText(texto);
          state.instituicaoMensagem = "Lista de logins copiada.";
        } catch(_e){
          state.instituicaoErro = "Não consegui copiar. Selecione e copie a tabela mostrada.";
        }
        render();
        break;
      }

      case "confirmar-gerar-logins-lote": {
        const alvos = pessoasSemLogin();
        state.geracaoLoteConfirmando = false;
        state.geracaoLoteRodando = true;
        state.geracaoLoteResultado = null;
        const criados = [];
        const falhas = [];
        const usados = emailsUsadosDaUnidade();
        render();
        for(let i = 0; i < alvos.length; i++){
          const { tipo, ref } = alvos[i];
          state.geracaoLoteProgresso = `${i + 1} de ${alvos.length}.`;
          render();
          const dominio = tipo === "aluno" ? DOMINIO_ALUNO : DOMINIO_RESPONSAVEL;
          const emails = variantesDeEmail(ref.nome, dominio).filter(e => !usados.includes(e.toLowerCase()));
          const senha = senhaProvisoria();
          try {
            if(emails.length === 0) throw new Error("sem login livre para esse nome");
            const r = tipo === "aluno"
              ? await criarLoginParaAluno(ref, emails, senha)
              : await criarLoginParaResponsavelComAlternativas(ref, emails, senha);
            ref.uid = r.uid;
            ref.email = r.email;
            usados.push(r.email.toLowerCase());
            criados.push({ nome: ref.nome, tipo, email: r.email, senha });
          } catch(err){
            falhas.push({
              nome: ref.nome,
              motivo: err?.code?.startsWith?.("auth/") ? mensagemErroFirebase(err.code) : (err?.code || err?.message || "erro"),
            });
          }
        }
        state.geracaoLoteRodando = false;
        state.geracaoLoteProgresso = "";
        state.geracaoLoteResultado = { criados, falhas };
        render();
        break;
      }

      /* ---- Aba "Senhas e login" ---- */
      case "senhas-set-grupo":
        state.senhasLoginGrupo = el.dataset.key;
        render();
        break;

      case "senhas-liberar-lista":
        state.senhasLoginPedindoSenha = true;
        state.senhasLoginSenhaErro = "";
        render();
        document.getElementById("senhas-liberar-input")?.focus();
        break;

      case "senhas-liberar-cancelar":
        state.senhasLoginPedindoSenha = false;
        state.senhasLoginSenhaErro = "";
        render();
        break;

      case "senhas-ocultar-lista":
        bloquearListaDeSenhas();
        render();
        break;

      case "senhas-liberar-confirmar": {
        const digitada = document.getElementById("senhas-liberar-input")?.value || "";
        const usuarioAtual = auth.currentUser;
        if(!digitada){
          state.senhasLoginSenhaErro = "Digite sua senha.";
          render();
          break;
        }
        if(!usuarioAtual?.email){
          state.senhasLoginSenhaErro = "Sua sessão expirou. Saia e entre de novo.";
          render();
          break;
        }
        state.senhasLoginVerificando = true;
        state.senhasLoginSenhaErro = "";
        render();
        try {
          await reauthenticateWithCredential(usuarioAtual, EmailAuthProvider.credential(usuarioAtual.email, digitada));
          state.senhasLoginLiberadaAte = Date.now() + SENHAS_LISTA_MINUTOS * 60 * 1000;
          state.senhasLoginPedindoSenha = false;
          setTimeout(() => { if(!senhasListaLiberada() && state.senhasLoginLiberadaAte){ bloquearListaDeSenhas(); render(); } }, SENHAS_LISTA_MINUTOS * 60 * 1000 + 500);
        } catch(err){
          state.senhasLoginSenhaErro = err?.code === "auth/wrong-password" || err?.code === "auth/invalid-credential"
            ? "Senha incorreta."
            : mensagemErroFirebase(err?.code);
        } finally {
          state.senhasLoginVerificando = false;
          render();
        }
        break;
      }

      case "senhas-recarregar":
        carregarCredenciais(state.escolaSelecionadaId);
        break;

      case "senhas-toggle": {
        const uidT = el.dataset.uid;
        state.senhasLoginVisiveis = { ...(state.senhasLoginVisiveis || {}), [uidT]: !(state.senhasLoginVisiveis || {})[uidT] };
        render();
        break;
      }

      case "senhas-localizar": {
        const campo = document.getElementById("senhas-esqueci-input");
        state.senhasLoginEsqueci = (campo?.value || "").trim();
        state.senhasLoginConsulta = state.senhasLoginEsqueci;
        state.senhasLoginMsg = null;
        render();
        break;
      }

      case "senhas-limpar-busca":
        state.senhasLoginEsqueci = "";
        state.senhasLoginConsulta = "";
        render();
        break;

      case "senhas-enviar": {
        const p = pessoasDaAbaSenhas().find(x => x.uid === el.dataset.uid);
        if(!p || !p.senha) break;
        const texto = mensagemDeAcessoDaPessoa(p);
        const via = el.dataset.via;
        const ag = { docId: p.ref.id, tipo: p.tipo };
        if(via === "whatsapp"){
          window.open(whatsappLinkComTexto(telefoneValido(p.ref.contato) || "", texto), "_blank", "noopener");
          marcarAcessoEnviado(ag);
        } else if(via === "email"){
          marcarAcessoEnviado(ag);
          window.location.href = `mailto:${encodeURIComponent(p.ref.contato)}?subject=${encodeURIComponent("Seu acesso ao Educa+")}&body=${encodeURIComponent(texto)}`;
        } else {
          try {
            await navigator.clipboard.writeText(texto);
            state.senhasLoginMsg = { tipo: "ok", texto: `Mensagem de acesso de ${p.ref.nome} copiada.` };
            marcarAcessoEnviado(ag);
          } catch(_e){
            state.senhasLoginMsg = { tipo: "erro", texto: "Não consegui copiar. Use o botão Mostrar e copie a senha manualmente." };
          }
          render();
        }
        break;
      }

      case "senhas-gerar": {
        const p = pessoasDaAbaSenhas().find(x => x.uid === el.dataset.uid);
        if(!p || !p.uid) break;
        state.senhasLoginPreparando = p.uid;
        state.senhasLoginMsg = null;
        render();
        try {
          const r = await recriarLoginDaPessoa(p, emailsUsadosDaUnidade().map(e => e.toLowerCase()));
          state.senhasLoginMsg = { tipo: "ok", texto: `Login de ${p.ref.nome} recriado: ${r.email}${r.limpou ? "" : " (o login antigo ainda tem perfil: apague em Gestão > Senhas & acessos)"}.` };
        } catch(err){
          state.senhasLoginMsg = { tipo: "erro", texto: err?.code?.startsWith?.("auth/") ? mensagemErroFirebase(err.code) : `Não consegui recriar o login: ${err?.code || err?.message || "erro"}.` };
        } finally {
          state.senhasLoginPreparando = null;
          render();
        }
        break;
      }

      case "senhas-padronizar-lote":
        state.senhasLoteAlvo = "padrao";
        state.senhasLoteConfirmando = true;
        state.senhasLoteResultado = null;
        render();
        break;

      case "senhas-registrar-lote":
        state.senhasLoteAlvo = "semsenha";
        state.senhasLoteConfirmando = true;
        state.senhasLoteResultado = null;
        render();
        break;

      case "senhas-registrar-lote-cancelar":
        state.senhasLoteConfirmando = false;
        render();
        break;

      case "senhas-fechar-resultado-lote":
        state.senhasLoteResultado = null;
        render();
        break;

      case "senhas-registrar-lote-confirmar": {
        const alvos = pessoasDaAbaSenhas().filter(p => state.senhasLoteAlvo === "padrao" ? p.foraPadrao : (p.uid && !p.senha));
        state.senhasLoteConfirmando = false;
        state.senhasLoteRodando = true;
        state.senhasLoteResultado = null;
        let ok = 0;
        const falhas = [];
        const semLimpeza = [];
        const usados = emailsUsadosDaUnidade().map(e => e.toLowerCase());
        render();
        for(let i = 0; i < alvos.length; i++){
          const p = alvos[i];
          state.senhasLoteProgresso = `${i + 1} de ${alvos.length}.`;
          render();
          try {
            const r = await recriarLoginDaPessoa(p, usados);
            ok++;
            if(!r.limpou) semLimpeza.push(p.ref.nome);
          } catch(err){
            falhas.push({
              nome: p.ref.nome,
              motivo: err?.code?.startsWith?.("auth/") ? mensagemErroFirebase(err.code) : (err?.code || err?.message || "erro"),
            });
          }
        }
        state.senhasLoteRodando = false;
        state.senhasLoteProgresso = "";
        state.senhasLoteResultado = { ok, falhas, semLimpeza };
        render();
        break;
      }

      case "senhas-copiar-lista": {
        if(!senhasListaLiberada()) break;
        const texto = pessoasDaAbaSenhas().filter(p => p.uid && p.senha)
          .sort((a, b) => (a.ref.nome || "").localeCompare(b.ref.nome || "", "pt-BR"))
          .map(p => `${p.ref.nome} (${p.tipo === "aluno" ? "aluno" : "responsável"})\nLogin: ${p.email}\nSenha: ${p.senha}`).join("\n\n");
        try {
          await navigator.clipboard.writeText(texto);
          state.senhasLoginMsg = { tipo: "ok", texto: "Lista de logins e senhas copiada." };
        } catch(_e){
          state.senhasLoginMsg = { tipo: "erro", texto: "Não consegui copiar. Use “Baixar lista (planilha)”." };
        }
        render();
        break;
      }

      case "senhas-baixar-csv": {
        if(!senhasListaLiberada()) break;
        const protege = (v) => { const s = String(v ?? ""); return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; };
        const cab = ["Tipo", "Nome", "Curso / vínculo", "Login", "Senha", "Contato"];
        const linhasCsv = pessoasDaAbaSenhas().filter(p => p.uid)
          .sort((a, b) => (a.ref.nome || "").localeCompare(b.ref.nome || "", "pt-BR"))
          .map(p => [p.tipo === "aluno" ? "Aluno" : "Responsável", protege(p.ref.nome), protege(p.detalhe), p.email, p.senha, protege(p.ref.contato || "")]);
        const csv = "\ufeff" + [cab, ...linhasCsv].map(l => l.map(c => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\r\n");
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url; a.download = "senhas-e-login.csv";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        break;
      }

      case "set-new-user-role":
        await mudarPapelNovoUsuario(el.dataset.role);
        break;

      case "ir-para-acessos":
        state.instTab = "gestao";
        state.gestaoSubTab = "acessos";
        render();
        garantirPessoasDaUnidade();
        break;

      case "whatsapp-suporte":
        window.open(whatsappLink(SUPORTE_TECNICO.whatsapp), "_blank", "noopener");
        break;

      /* ---- Certificados (lado de quem anexa: secretaria/professor) ---- */
      case "set-cert-turma": {
        state.certTurmaId = el.dataset.id;
        state.certFormAlunoNome = null;
        state.certFormLivro = "";
        state.certFormAno = "";
        state.certFormLink = "";
        state.certFormErro = "";
        state.certExcluirConfirmId = null;
        render();
        const turmasCert = state.screen === "instituicao" ? (state.instTurmas || []) : (state.data.professorTurmas || []);
        const turmaCert = turmasCert.find(t => t.id === state.certTurmaId);
        if(turmaCert) carregarCertificadosDaTurma(turmaCert);
        break;
      }
      case "abrir-certificado-form":
        state.certFormAlunoNome = el.dataset.aluno;
        state.certFormLivro = "";
        state.certFormAno = "";
        state.certFormLink = "";
        state.certFormErro = "";
        render();
        break;
      case "cancelar-certificado-form":
        state.certFormAlunoNome = null;
        state.certFormLivro = "";
        state.certFormAno = "";
        state.certFormLink = "";
        state.certFormErro = "";
        render();
        break;
      case "salvar-certificado": {
        const alunoNomeCert = el.dataset.aluno;
        const livroCert = (state.certFormLivro || "").trim();
        const anoCert = Number(state.certFormAno || new Date().getFullYear());
        const linkCert = (state.certFormLink || "").trim();
        if(!livroCert){
          state.certFormErro = "Informe o livro.";
          render();
          break;
        }
        if(!Number.isInteger(anoCert) || anoCert < 2020){
          state.certFormErro = "Escolha o ano (de 2020 em diante).";
          render();
          break;
        }
        if(!/^https?:\/\//i.test(linkCert)){
          state.certFormErro = "Cole o link do Drive (começando com http:// ou https://).";
          render();
          break;
        }
        const turmasCertSalvar = state.screen === "instituicao" ? (state.instTurmas || []) : (state.data.professorTurmas || []);
        const turmaCertSalvar = turmasCertSalvar.find(t => t.id === state.certTurmaId);
        if(!turmaCertSalvar) break;
        state.certFormErro = "";
        state.certSalvando = true;
        render();
        try {
          const salvo = await salvarCertificado(turmaCertSalvar, alunoNomeCert, livroCert, anoCert, linkCert);
          state.certLista = [...(state.certLista || []).filter(c => c.id !== salvo.id), salvo];
          state.certFormAlunoNome = null;
          state.certFormLivro = "";
          state.certFormAno = "";
          state.certFormLink = "";
        } catch(err){
          console.error("Erro ao salvar certificado:", err?.code, err);
          state.certFormErro = `Não foi possível salvar o certificado${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        } finally {
          state.certSalvando = false;
          render();
        }
        break;
      }
      case "excluir-certificado": {
        const certId = el.dataset.id;
        if(state.certExcluirConfirmId !== certId){
          state.certExcluirConfirmId = certId;
          render();
          break;
        }
        state.certExcluirConfirmId = null;
        state.certExcluindoId = certId;
        render();
        try {
          await excluirCertificado(certId);
          state.certLista = (state.certLista || []).filter(c => c.id !== certId);
        } catch(err){
          console.error("Erro ao excluir certificado:", err?.code, err);
          state.certErro = `Não foi possível excluir o certificado${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        } finally {
          state.certExcluindoId = null;
          render();
        }
        break;
      }
      /* ---------------- Avaliações ---------------- */
      case "aval-sub": {
        const a = state.aval;
        a.sub = el.dataset.sub === "institucional" ? "institucional" : "boletim";
        a.instOk = false;
        a.instErro = "";
        a.impressaoErro = "";
        render();
        if(state.screen === "instituicao"){
          if(a.sub === "institucional"){
            carregarResultadosInstitucionais(state.escolaSelecionadaId);
            carregarConfigAvaliacaoInstitucional(state.escolaSelecionadaId);
          }
        } else {
          carregarAvaliacoesDoAluno(calAlunoAtual());
        }
        break;
      }
      case "aval-turma": {
        const a = state.aval;
        a.turmaId = el.dataset.id;
        a.alunoNome = null;
        a.form = null;
        a.formErro = "";
        a.formOk = false;
        a.impressaoErro = "";
        render();
        const turmaAval = avalTurmaAtual();
        if(turmaAval) carregarBoletinsDaTurma(turmaAval);
        break;
      }
      case "aval-abrir-aluno":
        avalAbrirAluno(el.dataset.aluno);
        break;
      case "aval-voltar":
        state.aval.alunoNome = null;
        state.aval.form = null;
        state.aval.formErro = "";
        state.aval.formOk = false;
        state.aval.impressaoErro = "";
        render();
        break;
      case "aval-marcar": {
        const f = state.aval.form;
        const crit = el.dataset.crit;
        const nivel = el.dataset.nivel;
        if(!f || !CRITERIOS_BOLETIM.some(c => c.id === crit) || !NIVEIS_BOLETIM.some(n => n.id === nivel)) break;
        const sem = el.dataset.sem === "2" ? "sem2" : "sem1";
        f[sem][crit] = f[sem][crit] === nivel ? "" : nivel;   // clicar de novo no X limpa a marcação
        state.aval.formOk = false;
        render();
        break;
      }
      case "aval-feedback-padrao":
        if(state.aval.form){
          state.aval.form.feedback = FEEDBACK_PADRAO;
          state.aval.formOk = false;
          render();
        }
        break;
      case "aval-salvar": {
        const a = state.aval;
        const turmaAval = avalTurmaAtual();
        if(!turmaAval || !a.form || !a.alunoNome || a.salvando) break;
        const erroForm = validarBoletimForm(a.form);
        if(erroForm){
          a.formErro = erroForm;
          a.formOk = false;
          render();
          break;
        }
        a.formErro = "";
        a.formOk = false;
        a.salvando = true;
        render();
        try {
          const salvo = await salvarBoletimIngles(turmaAval, a.alunoNome, a.form);
          a.lista = [...(a.lista || []).filter(b => b.id !== salvo.id), salvo];
          a.listaTurmaId = turmaAval.id;
          a.form = boletimParaForm(salvo);   // reflete a formatação final (ex.: 9 -> 9,0)
          a.formOk = true;
        } catch(err){
          console.error("Erro ao salvar o boletim:", err?.code, err);
          a.formErro = "Não foi possível salvar o boletim. Tente de novo.";
        } finally {
          a.salvando = false;
          render();
        }
        break;
      }
      case "aval-imprimir": {
        const a = state.aval;
        let dados = null;
        if(el.dataset.src === "form"){
          if(a.form && a.alunoNome){
            const erroForm = validarBoletimForm(a.form);
            if(erroForm){
              a.formErro = erroForm;
              render();
              break;
            }
            dados = { alunoNome: a.alunoNome, form: boletimParaForm(formParaBoletim(a.form)) };
          }
        } else {
          const registro = Object.values(a.boletimCache).flatMap(c => c.registros).find(r => r.id === el.dataset.id);
          if(registro) dados = { alunoNome: registro.alunoNome, form: boletimParaForm(registro) };
        }
        if(!dados) break;
        const abriu = abrirBoletimParaImpressao(dados);
        a.impressaoErro = abriu ? "" : "O navegador bloqueou a nova aba. Libere os pop-ups deste site e tente de novo.";
        if(!abriu) render();
        break;
      }
      case "aval-inst-nota": {
        const alunoAval = calAlunoAtual();
        if(!alunoAval) break;
        const config = avalConfigAtual(alunoAval.escolaId);
        const q = el.dataset.q;
        const nota = Number(el.dataset.nota);
        if(!config.ativo || !config.perguntas.some(p => p.id === q) || !(nota >= 1 && nota <= 5)) break;
        avalInstFormDe(alunoAval).respostas[q] = nota;
        state.aval.instOk = false;
        state.aval.instErro = "";
        render();
        break;
      }
      case "aval-inst-enviar": {
        const alunoAval = calAlunoAtual();
        if(alunoAval && !state.aval.instSalvando) await enviarAvaliacaoInstitucional(alunoAval);
        break;
      }
      case "aval-config-toggle":
        if(state.escolaSelecionadaId){
          avalConfigToggleAtivo(state.escolaSelecionadaId);
          render();
        }
        break;
      case "aval-config-pergunta-add":
        if(state.escolaSelecionadaId){
          avalConfigAdicionarPergunta(state.escolaSelecionadaId);
          render();
        }
        break;
      case "aval-config-pergunta-remover":
        if(state.escolaSelecionadaId){
          avalConfigRemoverPergunta(state.escolaSelecionadaId, Number(el.dataset.idx));
          render();
        }
        break;
      case "aval-config-restaurar":
        if(state.escolaSelecionadaId){
          avalConfigRestaurarPadrao(state.escolaSelecionadaId);
          render();
        }
        break;
      case "aval-config-salvar":
        if(state.escolaSelecionadaId && !state.aval.configSalvando){
          await salvarConfigAvaliacaoInstitucional(state.escolaSelecionadaId);
        }
        break;

      case "set-professor-tab":
        state.professorTab = el.dataset.key;
        state.cal.diaAberto = null;
        if(state.professorTab === "aulas") state.professorChamadaData = dataDeHojeISO();
        if(state.professorTab === "aulas") state.professorTurmaId = null;   // sempre abre na lista de hoje
        if(state.professorTab === "perfil"){
          state.perfilSubTab = "dados";
          state.fichaForm = null; state.fichaErro = ""; state.fichaMensagem = "";
          state.perfilSenhaErro = ""; state.perfilSenhaMensagem = "";
        }
        render();
        if(state.professorTab === "inicio"){ inicio.aoAbrir(); carregarRelatoriosProfessor(); }
        else if(state.professorTab === "calendario") carregarEventosDoProfessor();
        else if(state.professorTab === "horarios") horarios.aoAbrir();
        else if(state.professorTab === "aulas"){ horarios.preparar(); carregarChamadasDeHojeProfessor(); }
        else if(state.professorTab === "relatorios"){ horarios.preparar(); carregarRelatoriosProfessor(); }
        else if(state.professorTab === "aval") avalAbrirNoProfessor();
        else if(state.professorTab === "relconteudos") abrirRelatorioConteudos();
        else if(state.professorTab === "conteudos"){ state.contEdit = { escopo: "", id: null, texto: "", salvando: false }; state.contSubTab = "lista"; abrirRelatorioConteudos(); }
        break;
      case "pr-mes": {
        const atual=state.professorRelatorios.mes||dataDeHojeISO().slice(0,7), [a,m]=atual.split("-").map(Number), dt=new Date(a,m-1+Number(el.dataset.d),1);
        state.professorRelatorios.mes=`${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}`; render(); break;
      }
      case "pr-periodo": state.professorRelatorios.periodo=el.dataset.p; render(); break;
      case "pr-dia": state.professorRelatorios.data=el.dataset.data; state.professorRelatorios.periodo="dia"; state.professorRelatorios.mes=el.dataset.data.slice(0,7); render(); break;
      case "pr-navegar": {
        const R=state.professorRelatorios, base=new Date((R.data||dataDeHojeISO())+"T00:00:00");
        base.setDate(base.getDate()+Number(el.dataset.d)*(R.periodo==="semana"?7:1)); R.data=`${base.getFullYear()}-${String(base.getMonth()+1).padStart(2,"0")}-${String(base.getDate()).padStart(2,"0")}`; R.mes=R.data.slice(0,7); render(); break;
      }
      case "pr-pedir-ajuste":
        edubug.pedirAjuste(el.dataset.turma, el.dataset.data);
        break;
      case "pr-ir-data": {
        const data=el.dataset.data;
        if(!dentroDoPrazoProfessor(data,dataDeHojeISO())){alert(`O prazo do professor é de ${CHAMADA_PRAZO_DIAS} dias para registrar ou editar. Para uma chamada mais antiga, use "Solicitar ajuste" (a secretaria faz).`);break;}
        const diaAulas=horarios.aulasDoDia(data)||[], turma=(state.data.professorTurmas||[]).find(t=>t.id===el.dataset.turma) || (state.data.professorTurmas||[]).find(t=>diaAulas.some(a=>a.turma.id===t.id)) || (state.data.professorTurmas||[])[0];
        if(turma){ state.professorChamadaData=data; state.professorTab="aulas"; state.professorTurmaId=turma.id; render(); await carregarRegistroDoDia(turma); }
        break;
      }
      case "professor-voltar-aulas":
        state.professorTurmaId = null;
        state.professorChamadaData = dataDeHojeISO();
        render();
        window.scrollTo({ top: 0, behavior: "smooth" });
        carregarChamadasDeHojeProfessor();
        break;
      case "rel-dia-mover": {
        const d = Number(el.dataset.d);
        const base = state.relDia.data || dataDeHojeISO();
        await carregarRelatorioDoDia(state.escolaSelecionadaId, d === 0 ? dataDeHojeISO() : relSomarDias(base, d));
        break;
      }
      case "hist-chamada-carregar": await abrirChamadaHistoricaInstituicao(); break;
      case "hist-chamada-presenca": {
        const H=state.histChamada, aluno=el.dataset.aluno;
        H.presencas[aluno]=el.dataset.status; render(); break;
      }
      case "hist-chamada-salvar": await salvarChamadaHistoricaInstituicao(); break;
      case "set-professor-class": {
        state.professorTurmaId = el.dataset.id;
        state.professorChamadaData = state.professorChamadaData || dataDeHojeISO();
        state.professorNotasSalvas = false;
        state.professorNotasErro = "";
        state.professorAtividadeEditandoId = null;
        state.professorAtividadeNome = "";
        state.professorAtividadeExcluirConfirmId = null;
        const turma = professorTurmaAtual();
        if(turma) await Promise.all([carregarRegistroDoDia(turma), carregarAtividadesDaTurma(turma)]);
        else render();
        break;
      }

      case "set-presence": {
        const turma = professorTurmaAtual();
        if(turma){
          const key = `${turma.id}-${el.dataset.student}`;
          state.professorPresencas[key] = el.dataset.status;
          render();
        }
        break;
      }

      case "save-lesson-content": {
        const turma = professorTurmaAtual();
        if(!turma) break;
        if(!dentroDoPrazoProfessor(state.professorChamadaData || dataDeHojeISO(), dataDeHojeISO())){
          state.professorRegistroErro = `Esta aula passou do prazo de ${CHAMADA_PRAZO_DIAS} dias. Use "Solicitar ajuste" em Relatórios: a secretaria registra.`;
          render();
          break;
        }
        if(!state.professorConteudoSelecionadoId){
          state.professorRegistroErro = "Selecione ou cadastre o conteúdo trabalhado antes de registrar.";
          render();
          break;
        }
        state.professorRegistroErro = "";
        state.professorRegistroSalvando = true;
        render();
        try {
          const disciplina = turma.disciplina;
          const conteudoTexto = ((state.professorConteudosBanco[disciplina] || []).find(c => c.id === state.professorConteudoSelecionadoId) || {}).texto || "";
          const presencas = {};
          const observacoesAlunos = {};
          turma.alunos.forEach(aluno => {
            const key = `${turma.id}-${aluno}`;
            presencas[aluno] = state.professorPresencas[key] || "presente";
            observacoesAlunos[aluno] = state.professorObservacoes[key] || "";
          });
          const dataChamada=state.professorChamadaData || dataDeHojeISO();
          await setDoc(doc(db, "registrosAula", `${turma.id}_${dataChamada}`), {
            turmaId: turma.id,
            professorId: state.authUser.uid,
            escolaId: turma.escolaId,
            disciplina,
            data: dataChamada,
            conteudoId: state.professorConteudoSelecionadoId,
            conteudoTexto,
            observacao: state.professorConteudoObservacao || "",
            presencas,
            observacoesAlunos,
            turmaNome: turma.nome || "",
            professorNome: state.data.professorNome || "",
            registradoEm: new Date().toISOString(),
          });
          const registroCache={id:`${turma.id}_${dataChamada}`,turmaId:turma.id,turmaNome:turma.nome||"",professorId:state.authUser.uid,escolaId:turma.escolaId,disciplina,data:dataChamada};
          state.professorRelatorios.registros=[...(state.professorRelatorios.registros||[]).filter(r=>r.id!==registroCache.id),registroCache];
          state.professorRelatorios.carregado=true;
          state.professorRelatorios.pendenciasHistoricas=professorPendenciasHistoricas(state.professorRelatorios.registros);
          state.professorRegistroSalvo = true;
          state.professorChamadasHoje[turma.id] = resumoDeRegistro({
            turmaId: turma.id, professorId: state.authUser.uid, professorNome: state.data.professorNome || "",
            conteudoTexto, observacao: state.professorConteudoObservacao || "", presencas,
            registradoEm: new Date().toISOString(),
          });
          // Cópia por aluno, que alimenta o calendário do aluno e do responsável.
          // Se falhar, a chamada em si já está salva — só avisa o professor.
          try {
            await sincronizarCalendarioDaChamada(turma, presencas, observacoesAlunos, disciplina, { data: dataChamada });
          } catch(errCal){
            console.error("Erro ao atualizar o calendário dos alunos:", errCal?.code, errCal);
            state.professorRegistroErro = `A chamada foi salva, mas não foi possível atualizar o calendário dos alunos agora${errCal?.code ? ` (${errCal.code})` : ""}. Avise o suporte técnico.`;
          }
        } catch(err){
          state.professorRegistroErro = `Não foi possível salvar a chamada agora${err.code ? ` (${err.code})` : ""}. Tente de novo.`;
        } finally {
          state.professorRegistroSalvando = false;
          render();
        }
        break;
      }

      case "cadastrar-conteudo-na-chamada": {
        const disciplina = el.dataset.disciplina;
        const texto = (state.professorConteudoNovoTexto || "").trim();
        if(!texto){
          state.professorRegistroErro = "Digite o conteúdo antes de adicionar.";
          render();
          break;
        }
        state.professorRegistroErro = "";
        state.professorConteudoSalvando = true;
        render();
        try {
          const novoId = await criarConteudoNoBanco(disciplina, texto);
          state.professorConteudoSelecionadoId = novoId;
          state.professorConteudoCadastrando = false;
          state.professorConteudoNovoTexto = "";
          state.professorRegistroSalvo = false;
        } catch(err){
          state.professorRegistroErro = `Não foi possível cadastrar o conteúdo agora${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.professorConteudoSalvando = false;
          render();
        }
        break;
      }

      case "adicionar-conteudo-banco": {
        const disciplina = el.dataset.disciplina;
        const texto = (state.professorConteudosNovoTextoGerenciar || "").trim();
        if(!texto) break;
        state.professorConteudosErro = "";
        state.professorConteudosSalvando = true;
        render();
        try {
          await criarConteudoNoBanco(disciplina, texto);
          state.professorConteudosNovoTextoGerenciar = "";
        } catch(err){
          state.professorConteudosErro = `Não foi possível cadastrar o conteúdo agora${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.professorConteudosSalvando = false;
          render();
        }
        break;
      }

      case "excluir-conteudo-banco": {
        const escopo = el.dataset.escopo === "inst" ? "inst" : "prof";
        const ctx = contextoConteudos(escopo);
        const disciplina = el.dataset.disciplina;
        const id = el.dataset.id;
        if(!confirm("Excluir este conteúdo da lista? As aulas já registradas com ele continuam mostrando o texto.")) break;
        if(escopo === "inst") state.instConteudos.excluindoId = id; else state.professorConteudoExcluindoId = id;
        ctx.setErro("");
        render();
        try {
          await deleteDoc(doc(db, "conteudos", id));
          ctx.banco[disciplina] = (ctx.banco[disciplina] || []).filter(c => c.id !== id);
          if(escopo === "prof" && state.professorConteudoSelecionadoId === id) state.professorConteudoSelecionadoId = "";
        } catch(err){
          ctx.setErro(`Não foi possível excluir o conteúdo agora${err.code ? ` (${err.code})` : ""}.`);
        } finally {
          if(escopo === "inst") state.instConteudos.excluindoId = null; else state.professorConteudoExcluindoId = null;
          render();
        }
        break;
      }
      case "editar-conteudo-banco": {
        const escopo = el.dataset.escopo === "inst" ? "inst" : "prof";
        const ctx = contextoConteudos(escopo);
        const atual = Object.values(ctx.banco).flat().find(c => c.id === el.dataset.id);
        if(!atual) break;
        ctx.setErro("");
        state.contEdit = { escopo, id: atual.id, texto: atual.texto, salvando: false };
        render();
        const campo = document.getElementById("cont-edit-texto");
        if(campo){ campo.focus(); campo.setSelectionRange(campo.value.length, campo.value.length); }
        break;
      }
      case "rel-cont-escolher-turma": {
        const turma = relContTurmas().find(x => x.id === el.dataset.id);
        if(!turma) break;
        state.relCont.trocando = false;
        state.relCont.busca = "";
        await carregarRelatorioConteudos(turma);
        window.scrollTo({ top: 0, behavior: "smooth" });
        break;
      }
      case "rel-cont-abrir-dia":
        state.relCont.diaAberto = el.dataset.data;
        render();
        break;
      case "rel-cont-editar-dia": {
        if(state.screen !== "instituicao") break;
        const rc = state.relCont;
        const r = rc.registros.find(x => x.data === el.dataset.data);
        const turma = (state.instTurmas || []).find(x => x.id === rc.turmaId);
        if(!r || !turma) break;
        rc.edit = {
          data: r.data, conteudoTexto: r.conteudoTexto, observacao: r.observacao,
          presencas: { ...r.presencas }, obsAlunos: { ...r.observacoesAlunos },
          salvando: false, erro: "", banco: [],
        };
        render();
        // conteúdos do professor da turma, só pra sugerir no campo (falha não atrapalha)
        if(turma.professorId){
          try {
            const bs = await getDocs(query(collection(db, "conteudos"), where("professorId", "==", turma.professorId)));
            if(rc.edit && rc.edit.data === r.data){
              rc.edit.banco = bs.docs.filter(d => (d.data().disciplina || "") === (turma.disciplina || ""))
                .map(d => ({ id: d.id, texto: d.data().texto || "" }));
              render();
            }
          } catch(e){ console.warn("Conteúdos do professor indisponíveis na edição:", e?.code); }
        }
        break;
      }
      case "rel-edit-status": {
        const ed = state.relCont.edit;
        if(!ed || ed.salvando) break;
        ed.presencas[el.dataset.nome] = el.dataset.st;
        render();
        break;
      }
      case "rel-edit-cancelar":
        if(state.relCont.edit && !state.relCont.edit.salvando){ state.relCont.edit = null; render(); }
        break;
      case "rel-edit-salvar": {
        const rc = state.relCont, ed = rc.edit;
        if(!ed || ed.salvando || state.screen !== "instituicao") break;
        const turma = (state.instTurmas || []).find(x => x.id === rc.turmaId);
        const reg = rc.registros.find(x => x.data === ed.data);
        if(!turma || !reg) break;
        const texto = (ed.conteudoTexto || "").trim();
        if(!texto){ ed.erro = "Informe o conteúdo da aula."; render(); break; }
        const achado = (ed.banco || []).find(c => c.texto === texto);
        const conteudoId = achado ? achado.id : (reg.conteudoTexto === texto ? reg.conteudoId : "");
        const obsAlunos = {};
        Object.keys(ed.presencas).forEach(n => { obsAlunos[n] = (ed.obsAlunos[n] || "").trim(); });
        ed.salvando = true; ed.erro = "";
        render();
        try {
          await updateDoc(doc(db, "registrosAula", `${turma.id}_${ed.data}`), {
            conteudoId, conteudoTexto: texto,
            observacao: (ed.observacao || "").trim(),
            presencas: ed.presencas,
            observacoesAlunos: obsAlunos,
            ajustadoPorId: state.authUser.uid,
            ajustadoPorNome: state.perfil?.nome || "",
            ajustadoEm: new Date().toISOString(),
          });
          Object.assign(reg, { conteudoId, conteudoTexto: texto, observacao: (ed.observacao || "").trim(), presencas: { ...ed.presencas }, observacoesAlunos: obsAlunos });
          // cópia por aluno (calendário do aluno/responsável) — falha aqui não desfaz a correção
          try {
            await sincronizarCalendarioDaChamada(turma, ed.presencas, obsAlunos, turma.disciplina, {
              data: ed.data, nomes: Object.keys(ed.presencas), professorId: reg.professorId, professorNome: reg.professorNome,
            });
            rc.edit = null;
          } catch(errCal){
            console.error("Erro ao atualizar o calendário dos alunos:", errCal?.code, errCal);
            ed.salvando = false;
            ed.erro = `A aula foi corrigida, mas não foi possível atualizar o calendário dos alunos${errCal?.code ? ` (${errCal.code})` : ""}. Salve de novo para tentar outra vez.`;
          }
        } catch(err){
          ed.salvando = false;
          ed.erro = `Não foi possível salvar a correção agora${err.code ? ` (${err.code})` : ""}.`;
        }
        render();
        break;
      }
      case "rel-cont-fechar-dia":
        state.relCont.diaAberto = null;
        render();
        break;
      case "rel-cont-trocar": {
        state.relCont.trocando = true;
        render();
        const campo = document.getElementById("rel-cont-busca");
        if(campo) campo.focus();
        break;
      }
      case "escolher-conteudo-chamada":
        state.professorConteudoSelecionadoId = el.dataset.id;
        state.professorConteudoCadastrando = false;
        state.professorConteudoNovoTexto = "";
        state.professorConteudoBusca = "";
        state.professorConteudoTrocando = false;
        state.professorRegistroSalvo = false;
        state.professorRegistroErro = "";
        render();
        break;
      case "trocar-conteudo-chamada": {
        state.professorConteudoTrocando = true;
        state.professorConteudoBusca = "";
        render();
        const campo = document.getElementById("lesson-content-busca");
        if(campo) campo.focus();
        break;
      }
      case "abrir-novo-conteudo-chamada": {
        state.professorConteudoCadastrando = true;
        state.professorConteudoSelecionadoId = "";
        state.professorConteudoNovoTexto = (state.professorConteudoBusca || "").trim();
        state.professorConteudoTrocando = false;
        state.professorRegistroSalvo = false;
        state.professorRegistroErro = "";
        render();
        const campo = document.getElementById("novo-conteudo-chamada");
        if(campo){ campo.focus(); campo.setSelectionRange(campo.value.length, campo.value.length); }
        break;
      }
      case "cancelar-novo-conteudo-chamada":
        state.professorConteudoCadastrando = false;
        state.professorConteudoNovoTexto = "";
        render();
        break;
      case "set-cont-subtab":
        state.contSubTab = el.dataset.key === "turma" ? "turma" : "lista";
        state.contEdit = { escopo: "", id: null, texto: "", salvando: false };
        render();
        break;
      case "cancelar-edicao-conteudo":
        state.contEdit = { escopo: "", id: null, texto: "", salvando: false };
        render();
        break;
      case "salvar-edicao-conteudo": {
        const ed = state.contEdit;
        if(!ed.id || ed.salvando) break;
        const ctx = contextoConteudos(ed.escopo);
        const texto = (ed.texto || "").trim();
        if(!texto){ ctx.setErro("O conteúdo não pode ficar em branco."); render(); break; }
        ctx.setErro("");
        ed.salvando = true;
        render();
        try {
          const historicoOk = await editarConteudoNoBanco(ctx, ed.id, texto);
          state.contEdit = { escopo: "", id: null, texto: "", salvando: false };
          if(!historicoOk) ctx.setErro("Conteúdo corrigido na lista. As chamadas antigas continuam com o texto anterior (sem permissão para atualizá-las).");
        } catch(err){
          ed.salvando = false;
          ctx.setErro(`Não foi possível salvar a alteração agora${err.code ? ` (${err.code})` : ""}.`);
        }
        render();
        break;
      }
      case "adicionar-conteudo-inst": {
        const ci = state.instConteudos;
        const disciplina = el.dataset.disciplina;
        const texto = (ci.novoTexto || "").trim();
        if(!texto || !ci.profId) break;
        ci.erro = "";
        ci.salvando = true;
        render();
        try {
          const ref = doc(collection(db, "conteudos"));
          await setDoc(ref, { professorId: ci.profId, disciplina, texto, criadoPorId: state.authUser.uid });
          (ci.banco[disciplina] = ci.banco[disciplina] || []).push({ id: ref.id, texto });
          ci.novoTexto = "";
        } catch(err){
          ci.erro = `Não foi possível cadastrar o conteúdo agora${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          ci.salvando = false;
          render();
        }
        break;
      }
      case "save-grades": {
        const turma = professorTurmaAtual();
        if(!turma) break;
        const bimestre = state.professorAvaliacaoBimestre === 2 ? 2 : 1;
        const nomeAtividade = (state.professorAtividadeNome || "").trim();
        if(!nomeAtividade){
          state.professorNotasErro = "Digite o nome da atividade ou avaliação antes de salvar.";
          render();
          break;
        }
        const notasPorAluno = {};
        let algumaNota = false;
        turma.alunos.forEach(aluno => {
          const valor = state.professorNotas[`${turma.id}-${aluno}`];
          if(valor !== undefined && String(valor).trim() !== ""){
            const num = Number(valor);
            if(!isNaN(num)){ notasPorAluno[aluno] = num; algumaNota = true; }
          }
        });
        if(!algumaNota){
          state.professorNotasErro = "Lance a nota de pelo menos um aluno antes de salvar.";
          render();
          break;
        }
        state.professorNotasErro = "";
        state.professorNotasSalvando = true;
        state.professorNotasSalvas = false;
        render();
        try {
          const atividadeSalva = await salvarAtividade(turma, bimestre, nomeAtividade, notasPorAluno, state.professorAtividadeEditandoId);
          const idx = (state.professorAtividadesTodas || []).findIndex(a => a.id === atividadeSalva.id);
          if(idx >= 0) state.professorAtividadesTodas[idx] = atividadeSalva;
          else state.professorAtividadesTodas.push(atividadeSalva);
          state.professorAtividadeEditandoId = null;
          state.professorAtividadeNome = "";
          turma.alunos.forEach(aluno => { delete state.professorNotas[`${turma.id}-${aluno}`]; });
          state.professorNotasSalvas = true;
        } catch(err){
          state.professorNotasErro = `Não foi possível salvar as notas agora${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        } finally {
          state.professorNotasSalvando = false;
          render();
        }
        break;
      }

      case "set-bimestre": {
        const turma = professorTurmaAtual();
        state.professorAvaliacaoBimestre = Number(el.dataset.bimestre) === 2 ? 2 : 1;
        state.professorAtividadeEditandoId = null;
        state.professorAtividadeNome = "";
        state.professorNotasSalvas = false;
        state.professorNotasErro = "";
        state.professorAtividadeExcluirConfirmId = null;
        if(turma) turma.alunos.forEach(aluno => { delete state.professorNotas[`${turma.id}-${aluno}`]; });
        render();
        break;
      }

      case "editar-atividade": {
        const turma = professorTurmaAtual();
        const atividade = (state.professorAtividadesTodas || []).find(a => a.id === el.dataset.id);
        if(!turma || !atividade) break;
        state.professorAtividadeEditandoId = atividade.id;
        state.professorAtividadeNome = atividade.nome || "";
        state.professorNotasSalvas = false;
        state.professorNotasErro = "";
        turma.alunos.forEach(aluno => {
          const nota = atividade.notas ? atividade.notas[aluno] : undefined;
          state.professorNotas[`${turma.id}-${aluno}`] = (nota === undefined || nota === null) ? "" : String(nota);
        });
        render();
        break;
      }

      case "cancelar-edicao-atividade": {
        const turma = professorTurmaAtual();
        state.professorAtividadeEditandoId = null;
        state.professorAtividadeNome = "";
        state.professorNotasSalvas = false;
        state.professorNotasErro = "";
        if(turma) turma.alunos.forEach(aluno => { delete state.professorNotas[`${turma.id}-${aluno}`]; });
        render();
        break;
      }

      case "excluir-atividade": {
        const turma = professorTurmaAtual();
        const id = el.dataset.id;
        if(!turma || !id) break;
        if(state.professorAtividadeExcluirConfirmId !== id){   // 1º toque só pede confirmação
          state.professorAtividadeExcluirConfirmId = id;
          render();
          break;
        }
        state.professorAtividadeExcluindoId = id;
        render();
        try {
          await excluirAtividade(turma, id);
          state.professorAtividadesTodas = (state.professorAtividadesTodas || []).filter(a => a.id !== id);
          if(state.professorAtividadeEditandoId === id){
            state.professorAtividadeEditandoId = null;
            state.professorAtividadeNome = "";
            turma.alunos.forEach(aluno => { delete state.professorNotas[`${turma.id}-${aluno}`]; });
          }
        } catch(err){
          state.professorAtividadesErro = `Não foi possível excluir a atividade agora${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        } finally {
          state.professorAtividadeExcluirConfirmId = null;
          state.professorAtividadeExcluindoId = null;
          render();
        }
        break;
      }

      case "toggle-vinculo-aluno": {
        const id = el.dataset.id;
        const lista = state.novoUsuarioAlunosVinculados;
        state.novoUsuarioAlunosVinculados = lista.includes(id) ? lista.filter(x => x !== id) : [...lista, id];
        render();
        break;
      }

      case "toggle-disciplina-professor": {
        const curso = el.dataset.curso;
        const lista = state.novoUsuarioDisciplinas;
        state.novoUsuarioDisciplinas = lista.includes(curso) ? lista.filter(x => x !== curso) : [...lista, curso];
        render();
        break;
      }

      case "toggle-escola-professor": {
        const escId = el.dataset.escola;
        const lista = state.novoUsuarioEscolasIds;
        state.novoUsuarioEscolasIds = lista.includes(escId) ? lista.filter(x => x !== escId) : [...lista, escId];
        render();
        break;
      }

      case "create-user": {
        state.instituicaoErro = "";
        state.instituicaoMensagem = "";
        const role = state.novoUsuarioRole;
        const alunoRecreacao = role === "aluno" && ehTurmaDeRecreacao(state.novoUsuarioTurma);
        const precisaLogin = role === "professor" || role === "instituicao" || role === "responsavel" || (role === "aluno" && !alunoRecreacao);
        const nome = (state.novoUsuarioNome || "").trim();
        const email = alunoRecreacao ? "" : (state.novoUsuarioEmail || "").trim();
        const senha = alunoRecreacao ? "" : (state.novoUsuarioSenha || "");
        const turmaSelecionada = state.novoUsuarioTurma || "";
        const escolaId = state.escolaSelecionadaId;
        // professor pode ter marcado mais de uma unidade; sem nada marcado
        // (unidade única, ou form ainda não tocado), cai na unidade atual.
        const escolasIdsProfessor = state.novoUsuarioEscolasIds.length
          ? state.novoUsuarioEscolasIds
          : (escolaId ? [escolaId] : []);

        if(!nome){
          state.instituicaoErro = "Preencha o nome completo.";
          render();
          break;
        }
        if(precisaLogin && (!email || !senha)){
          state.instituicaoErro = "Preencha e-mail e senha provisória.";
          render();
          break;
        }
        if(precisaLogin && senha.length < 6){
          state.instituicaoErro = "A senha provisória precisa ter pelo menos 6 caracteres.";
          render();
          break;
        }
        if(role === "responsavel" && state.novoUsuarioAlunosVinculados.length === 0){
          state.instituicaoErro = "Selecione ao menos um aluno para vincular a este responsável.";
          render();
          break;
        }
        if(role === "aluno" && !state.novoUsuarioTurma){
          state.instituicaoErro = "Selecione o curso do aluno.";
          render();
          break;
        }
        if(role === "professor" && state.novoUsuarioDisciplinas.length === 0){
          state.instituicaoErro = "Selecione ao menos uma disciplina para o professor.";
          render();
          break;
        }
        if(role === "professor" && escolasIdsProfessor.length === 0){
          state.instituicaoErro = "Selecione ao menos uma unidade em que o professor dá aula.";
          render();
          break;
        }

        state.novoUsuarioSalvando = true;
        render();
        try {
          const contatoDigitado = (state.novoUsuarioContato || "").trim();
          const nomesVinculados = (state.instAlunos || [])
            .filter(a => state.novoUsuarioAlunosVinculados.includes(a.id)).map(a => a.nome);
          const criado = await criarUsuarioNaInstituicao({
            role, nome, email, senha, escolaId,
            escolasIds: escolasIdsProfessor,
            turma: turmaSelecionada,
            disciplinas: state.novoUsuarioDisciplinas,
            contato: state.novoUsuarioContato,
            alunosIds: state.novoUsuarioAlunosVinculados,
            sexo: state.novoUsuarioSexo,
            parentesco: role === "responsavel" ? state.novoUsuarioParentesco : "",
            // se o login gerado já estiver ocupado (homônimo em outra unidade), tenta a próxima variação
            emailsAlternativos: (role === "aluno" || role === "responsavel") && !state.novoUsuarioEmailManual
              ? variantesDeEmail(nome, role === "aluno" ? DOMINIO_ALUNO : DOMINIO_RESPONSAVEL).filter(e => e !== email)
              : [],
          });
          state.acessoGerado = (precisaLogin && email && senha) ? {
            role, nome, senha,
            email: criado?.email || email,
            contato: contatoDigitado,
            nomeAluno: nomesVinculados.join(" e "),
            tipo: role,
            docId: criado?.alunoId || criado?.responsavelId || "",
          } : null;
          state.instituicaoMensagem = alunoRecreacao
            ? `Aluno "${nome}" cadastrado (Recreação, sem login). Agora cadastre o responsável e vincule a este aluno.`
            : precisaLogin
            ? `Usuário "${nome}" criado com sucesso. Passe o e-mail e a senha provisória para a pessoa.`
            : `Cadastro de "${nome}" salvo com sucesso.`;
          // limpa o formulário, mantendo o papel selecionado
          state.novoUsuarioNome = "";
          state.novoUsuarioEmail = "";
          state.novoUsuarioSenha = "";
          state.novoUsuarioEmailManual = false;
          state.novoUsuarioTurma = "";
          state.novoUsuarioDisciplinas = [];
          state.novoUsuarioEscolasIds = [];
          state.novoUsuarioContato = "";
          state.novoUsuarioParentesco = "";
          state.novoUsuarioSexo = "";
          state.novoUsuarioAlunosVinculados = [];
          if(role === "aluno" && state.data.escolas[escolaId]){
            // reflete o novo aluno na lista local sem precisar recarregar
            state.data.escolas[escolaId].alunos.push({ nome, turma: turmaSelecionada });
            // força recarregar a lista de verdade (com id) na próxima vez que a aba Alunos abrir
            state.instAlunos = null;
          }
        } catch(err){
          const isAuthErr = typeof err.code === "string" && err.code.startsWith("auth/");
          if(isAuthErr){
            state.instituicaoErro = mensagemErroFirebase(err.code);
          } else if(err.code === "permission-denied"){
            state.instituicaoErro = "O Firestore recusou a gravação (permission-denied). As regras de segurança ainda não liberam escrita para a instituição — ajuste as regras e tente de novo.";
          } else {
            state.instituicaoErro = `Não foi possível criar o cadastro${err.code ? ` (${err.code})` : ""}${err.message ? `: ${err.message}` : ". Tente novamente."}`;
          }
        } finally {
          state.novoUsuarioSalvando = false;
          render();
        }
        break;
      }

      case "abrir-importar-contratos-modal": {
        // Se ainda tem leitura/importação andando, ou contratos lidos esperando
        // conferência, reabre sem apagar nada. Só começa do zero quando acabou.
        const pendentes = state.importContratosItens.some(it => it.status !== "ok");
        state.importContratosModalAberto = true;
        state.importContratosFimNaoVisto = false;
        state.importContratosDuplicados = 0;
        if(!importContratosOcupado() && !pendentes){
          state.importContratosItens = [];
          state.importContratosResumo = null;
        }
        render();
        garantirPessoasDaUnidade();
        break;
      }

      case "reabrir-importar-contratos-modal":
        state.importContratosModalAberto = true;
        state.importContratosFimNaoVisto = false;
        render();
        break;

      case "dispensar-import-chip":
        state.importContratosFimNaoVisto = false;
        render();
        break;

      case "import-contratos-limpar":
        if(!importContratosOcupado()){
          state.importContratosItens = [];
          state.importContratosResumo = null;
          state.importContratosDuplicados = 0;
        }
        render();
        break;

      case "fechar-importar-contratos-modal":
        state.importContratosModalAberto = false;
        render();
        break;

      case "import-contrato-toggle": {
        const item = state.importContratosItens[Number(el.dataset.row)];
        if(item) item.selecionado = !item.selecionado;
        render();
        break;
      }

      case "import-contrato-toggle-acesso": {
        const item = state.importContratosItens[Number(el.dataset.row)];
        if(item) item.criarAcesso = !item.criarAcesso;
        render();
        break;
      }

      case "import-contrato-assinatura": {
        const item = state.importContratosItens[Number(el.dataset.row)];
        if(item && item.status !== "ok") item.assinado = el.dataset.valor === "assinado";
        render();
        break;
      }

      case "import-contrato-assinatura-todos":
        state.importContratosItens.forEach(it => {
          if(it.status !== "ok") it.assinado = el.dataset.valor === "assinado";
        });
        render();
        break;

      case "import-contrato-enviar": {
        const item = state.importContratosItens[Number(el.dataset.row)];
        if(!item || !item.arquivo) break;
        const destino = destinoDoContratoImportado(item.contrato);
        const resultado = await enviarContratoParaAssinatura({
          arquivo: item.arquivo,
          alunoNome: item.contrato.alunoNome,
          respNome: destino.nome,
          numero: destino.numero,
        });
        item.envioMsg = textoResultadoEnvio(resultado);
        if((resultado === "compartilhado" || resultado === "manual") && item.alunoId){
          await marcarContratoEnviado(item.alunoId);
        }
        render();
        break;
      }

      case "contrato-pendente-enviar": {
        const alunoId = el.dataset.aluno;
        const aluno = (state.instAlunos || []).find(a => a.id === alunoId);
        const arquivo = state.contratoArquivosEnvio[alunoId];
        if(!aluno || !arquivo) break;
        const destino = destinoDoContratoDoAluno(aluno);
        const resultado = await enviarContratoParaAssinatura({
          arquivo, alunoNome: aluno.nome, respNome: destino.nome, numero: destino.numero,
        });
        state.contratoEnvioMsg[alunoId] = textoResultadoEnvio(resultado);
        if(resultado === "compartilhado" || resultado === "manual") await marcarContratoEnviado(alunoId);
        render();
        break;
      }

      case "contrato-pendente-assinado": {
        const alunoId = el.dataset.aluno;
        try {
          await gravarStatusContrato(alunoId, "assinado");
          delete state.contratoArquivosEnvio[alunoId];
          delete state.contratoEnvioMsg[alunoId];
        } catch(err){
          console.error("Erro ao marcar contrato como assinado:", err);
          state.contratoEnvioMsg[alunoId] = `Não consegui salvar${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        }
        render();
        break;
      }

      case "import-contrato-enviar-acesso": {
        const item = state.importContratosItens[Number(el.dataset.row)];
        if(!item || !item.acessos) break;
        const c = item.contrato;
        const quem = el.dataset.quem;
        if(quem.startsWith("extra-")){
          const x = (item.acessos.extras || [])[Number(quem.slice(6))];
          if(x) abrirWhatsappDeAcesso({
            ehResponsavel: true, acesso: x.acesso, nomeAluno: contratoNomesAlunos(c, true),
            nomeDestino: x.nome, contato: x.contato,
          });
          break;
        }
        const ehResp = quem === "resp";
        const ehAluno2 = quem === "aluno2";
        abrirWhatsappDeAcesso({
          ehResponsavel: ehResp,
          acesso: ehResp ? item.acessos.responsavel : ehAluno2 ? item.acessos.aluno2 : item.acessos.aluno,
          nomeAluno: contratoNomesAlunos(c, true),
          nomeDestino: ehResp ? c.respNome : ehAluno2 ? c.aluno2Nome : c.alunoNome,
          contato: ehResp ? c.contatoResp : ehAluno2 ? c.contatoAluno2 : c.contatoAluno,
        });
        break;
      }

      case "contrato-enviar-acesso": {
        const c = state.contrato;
        const r = c.resultadoAcessos;
        if(!r) break;
        const quem = el.dataset.quem;
        if(quem.startsWith("extra-")){
          const x = (r.extras || [])[Number(quem.slice(6))];
          if(x) abrirWhatsappDeAcesso({
            ehResponsavel: true, acesso: x.acesso, nomeAluno: contratoNomesAlunos(c, true),
            nomeDestino: x.nome, contato: x.contato,
          });
          break;
        }
        const ehResp = quem === "resp";
        const ehAluno2 = quem === "aluno2";
        abrirWhatsappDeAcesso({
          ehResponsavel: ehResp,
          acesso: ehResp ? r.responsavel : ehAluno2 ? r.aluno2 : r.aluno,
          nomeAluno: contratoNomesAlunos(c, true),
          nomeDestino: ehResp ? c.respNome : ehAluno2 ? c.aluno2Nome : c.alunoNome,
          contato: ehResp ? c.contatoResp : ehAluno2 ? c.contatoAluno2 : c.contatoAluno,
        });
        break;
      }

      case "resp-extra-add":
      case "resp-extra-remove": {
        const escopoImport = el.dataset.escopo === "import";
        const alvo = escopoImport ? state.importContratosItens[Number(el.dataset.row)]?.contrato : state.contrato;
        if(!alvo) break;
        alvo.respsExtras = alvo.respsExtras || [];
        if(action === "resp-extra-add"){
          alvo.respsExtras.push({ nome: "", parentesco: "", contato: "", email: "", senha: "" });
        } else {
          alvo.respsExtras.splice(Number(el.dataset.idx), 1);
        }
        render();
        if(action === "resp-extra-add"){
          // leva o cursor direto pro nome da pessoa recém-adicionada
          const idx = alvo.respsExtras.length - 1;
          document.querySelector(`[data-resp-extra="nome"][data-escopo="${el.dataset.escopo}"][data-row="${el.dataset.row}"][data-idx="${idx}"]`)?.focus();
        }
        break;
      }

      case "ver-contrato": {
        const meta = acharContratoSalvo(el.dataset.id);
        if(meta) await abrirContratoNoApp(meta);
        break;
      }

      case "fechar-contrato-vis":
        contratoVisFechar();
        render();
        break;

      case "contrato-guia-abrir":
        state.contratoGuia = { id: el.dataset.id };
        render();
        break;

      case "contrato-guia-fechar":
        state.contratoGuia = null;
        render();
        break;

      case "contrato-backup-abrir":
      case "contrato-backup-baixar": {
        const id = el.dataset.id;
        const item = state.contratosGerados.itens.find(i => i.id === id);
        if(!item) break;
        const baixar = action === "contrato-backup-baixar";
        // a janela precisa abrir no clique, antes do await, senão o navegador bloqueia
        const janela = baixar ? null : window.open("", "_blank");
        if(!baixar && !janela){ alert("O navegador bloqueou a janela. Libere os pop-ups deste site e tente de novo."); break; }
        state.contratoOcupado["bk_" + id] = true;
        render();
        try {
          const html = await lerHtmlDoBackup(id);
          if(baixar){
            const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
            const a = document.createElement("a");
            a.href = url; a.download = nomeArquivoBackup(item);
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
          } else {
            janela.document.open(); janela.document.write(html); janela.document.close();
          }
        } catch(err){
          console.error("Erro ao abrir backup do contrato:", err);
          if(janela) janela.close();
          alert("Não consegui abrir esta cópia agora. Tente de novo.");
        } finally {
          delete state.contratoOcupado["bk_" + id];
          render();
        }
        break;
      }

      case "baixar-contrato": {
        const meta = acharContratoSalvo(el.dataset.id);
        if(!meta) break;
        try { await baixarContratoSalvo(meta); }
        catch(err){ console.error("Erro ao baixar contrato:", err); alert("Não consegui baixar este contrato agora. Tente de novo."); }
        break;
      }

      case "contrato-salvo-enviar": {
        const meta = acharContratoSalvo(el.dataset.id);
        const aluno = meta && (state.instAlunos || []).find(a => a.id === meta.alunoId);
        if(!meta || !aluno) break;
        state.contratoOcupado[meta.id] = true;
        render();
        try {
          const arquivo = await arquivoDoContratoSalvo(meta);
          const destino = destinoDoContratoDoAluno(aluno);
          // mantém o prazo anterior se ainda não venceu; senão conta de novo a partir de hoje
          const prazo = (meta.prazoAssinatura && diasAteISO(meta.prazoAssinatura) >= 0)
            ? meta.prazoAssinatura : prazoPadraoAssinatura();
          const resultado = await enviarContratoParaAssinatura({
            arquivo, alunoNome: aluno.nome, respNome: destino.nome, numero: destino.numero, prazo,
          });
          state.contratoEnvioMsg[meta.id] = textoResultadoEnvio(resultado);
          if(resultado === "compartilhado" || resultado === "manual") await marcarContratoSalvoEnviado(meta, prazo);
        } catch(err){
          console.error("Erro ao enviar contrato salvo:", err);
          state.contratoEnvioMsg[meta.id] = `Não consegui preparar o PDF${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        }
        delete state.contratoOcupado[meta.id];
        render();
        break;
      }

      case "contrato-salvo-assinado": {
        const meta = acharContratoSalvo(el.dataset.id);
        if(!meta) break;
        state.contratoOcupado[meta.id] = true;
        render();
        try {
          await marcarContratoSalvoAssinado(meta);
          delete state.contratoEnvioMsg[meta.id];
        } catch(err){
          console.error("Erro ao marcar contrato como assinado:", err);
          state.contratoEnvioMsg[meta.id] = `Não consegui salvar${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        }
        delete state.contratoOcupado[meta.id];
        render();
        break;
      }

      case "contrato-salvo-excluir": {
        const meta = acharContratoSalvo(el.dataset.id);
        if(!meta) break;
        if(!confirm(`Excluir o contrato "${meta.nome}"? O PDF sai do sistema e deixa de aparecer para os responsáveis.`)) break;
        state.contratoOcupado[meta.id] = true;
        render();
        try {
          await excluirContratoSalvo(meta);
        } catch(err){
          console.error("Erro ao excluir contrato:", err);
          state.contratoEnvioMsg[meta.id] = `Não consegui excluir${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        }
        delete state.contratoOcupado[meta.id];
        render();
        break;
      }

      case "contrato-pendente-salvar": {
        const alunoId = el.dataset.aluno;
        const aluno = (state.instAlunos || []).find(a => a.id === alunoId);
        const arquivo = state.contratoArquivosEnvio[alunoId];
        if(!aluno || !arquivo) break;
        const problema = validarArquivoContrato(arquivo);
        if(problema){ state.contratoEnvioMsg[alunoId] = problema; render(); break; }
        state.contratoEnvioMsg[alunoId] = "Salvando…";
        render();
        try {
          await salvarContratoPdf({
            alunoId, escolaId: state.escolaSelecionadaId, arquivo,
            status: "pendente", enviadoEm: aluno.contratoEnviadoEm || "",
          });
          await sincronizarResumoContratos(alunoId, state.escolaSelecionadaId);
          delete state.contratoArquivosEnvio[alunoId];
          delete state.contratoEnvioMsg[alunoId];
        } catch(err){
          console.error("Erro ao salvar contrato pendente:", err);
          state.contratoEnvioMsg[alunoId] = `Não consegui salvar${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        }
        render();
        break;
      }

      case "import-contrato-remover":
        state.importContratosItens.splice(Number(el.dataset.row), 1);
        render();
        break;

      case "import-contrato-confirmar": {
        const itens = state.importContratosItens.filter(it => it.selecionado && it.status !== "ok");
        if(!itens.length) break;

        state.importContratosSalvando = true;
        state.importContratosProgresso = { feito: 0, total: itens.length };
        state.importContratosResumo = null;
        renderImportContratos();

        // acumula os logins já usados/escolhidos NESTA leva, pra dois
        // homônimos do mesmo lote não saírem com o mesmo login antes
        // mesmo de qualquer um ter sido gravado no banco
        let emailsLote = emailsUsadosDaUnidade();
        const resumo = { criados: 0, atualizados: 0, comLogin: 0, pendentes: 0, erros: 0 };

        for(const item of itens){
          const c = item.contrato;
          item.status = "salvando";
          renderImportContratos();

          const problema = !c.alunoNome.trim() ? "Falta o nome do aluno."
            : (c.segundoAluno && !(c.aluno2Nome || "").trim()) ? "Falta o nome do segundo aluno."
            : !c.cnpj ? "Falta escolher o CNPJ."
            : !c.curso ? "Falta escolher o curso."
            : "";
          if(problema){
            item.status = "erro";
            item.erro = problema;
            resumo.erros++;
            state.importContratosProgresso.feito++;
            renderImportContratos();
            continue;
          }

          if(item.criarAcesso){
            // limpa e sorteia de novo contra a lista mais atual do lote,
            // garantindo que ninguém saia com login repetido
            c.emailAluno = ""; c.senhaAluno = "";
            c.emailAluno2 = ""; c.senhaAluno2 = "";
            c.emailResp = ""; c.senhaResp = "";
            (c.respsExtras || []).forEach(e => { e.email = ""; e.senha = ""; });
            contratoSugerirAcessos(c, emailsLote);
          } else {
            c.emailAluno = ""; c.senhaAluno = "";
            c.emailAluno2 = ""; c.senhaAluno2 = "";
            c.emailResp = ""; c.senhaResp = "";
            (c.respsExtras || []).forEach(e => { e.email = ""; e.senha = ""; });
          }

          c.contratoStatus = item.assinado ? "assinado" : "pendente";

          const jaExistiaAntes = (state.instAlunos || [])
            .some(a => normalizarNome(a.nome) === normalizarNome(c.alunoNome));

          try {
            const resultado = await criarCadastrosDoContrato(c);
            if(jaExistiaAntes) resumo.atualizados++; else resumo.criados++;
            if(resultado.aluno) { emailsLote.push(resultado.aluno.email); resumo.comLogin++; }
            if(resultado.aluno2){ emailsLote.push(resultado.aluno2.email); resumo.comLogin++; }
            if(resultado.responsavel){ emailsLote.push(resultado.responsavel.email); resumo.comLogin++; }
            (resultado.extras || []).forEach(x => { emailsLote.push(x.acesso.email); resumo.comLogin++; });
            item.status = "ok";
            item.alunoId = resultado.alunoId || null;
            item.acessos = { aluno: resultado.aluno, aluno2: resultado.aluno2, responsavel: resultado.responsavel, extras: resultado.extras || [] };
            if(!item.assinado) resumo.pendentes++;
            item.avisos = resultado.avisos || [];

            // Deixa o PDF guardado no cadastro (um contrato por aluno do PDF,
            // pra o segundo irmão também ter o dele).
            if(item.arquivo){
              const problemaPdf = validarArquivoContrato(item.arquivo);
              if(problemaPdf){
                item.avisos.push(`O PDF não foi salvo no sistema: ${problemaPdf} Anexe pela ficha do aluno.`);
              } else {
                try {
                  for(const idAluno of [resultado.alunoId, resultado.alunoId2].filter(Boolean)){
                    await salvarContratoPdf({
                      alunoId: idAluno, escolaId: state.escolaSelecionadaId, arquivo: item.arquivo,
                      status: item.assinado ? "assinado" : "pendente",
                    });
                    await sincronizarResumoContratos(idAluno, state.escolaSelecionadaId);
                  }
                  item.avisos.push("PDF do contrato salvo no sistema (a secretaria e os responsáveis conseguem abrir).");
                } catch(errPdf){
                  console.error("Erro ao salvar o PDF do contrato importado:", errPdf);
                  item.avisos.push(`Cadastro feito, mas não consegui salvar o PDF no sistema${errPdf?.code ? ` (${errPdf.code})` : ""}. Anexe pela ficha do aluno.`);
                }
              }
            }
          } catch(err){
            console.error("Erro ao importar contrato:", item.arquivoNome, err);
            item.status = "erro";
            item.erro = mensagemErroAcessosContrato(err);
            resumo.erros++;
          }

          state.importContratosProgresso.feito++;
          renderImportContratos();
        }

        state.importContratosSalvando = false;
        state.importContratosResumo = resumo;
        state.importContratosFimNaoVisto = !state.importContratosModalAberto;
        renderImportContratos();
        garantirPessoasDaUnidade();
        break;
      }

      case "set-contratos-tab":
        state.contratosTab = el.dataset.key;
        if(el.dataset.key === "renovar" || el.dataset.key === "novo-curso") garantirPessoasDaUnidade();
        render();
        break;

      case "renov-filtro":
        state.renovFiltro = el.dataset.key === "todos" ? "todos" : "atencao";
        render();
        break;

      case "renovar-abrir":
        abrirRenovacaoDoAluno(el.dataset.aluno, el.dataset.mat, el.dataset.meses);
        break;

      case "renov-fechar":
        if(state.renovacao.salvando) break;
        state.renovacao = renovacaoEstadoInicial();
        render();
        break;

      case "renov-sem-responsavel": {
        const r = state.renovacao;
        r.base = r.base || {};
        r.base.semResponsavel = !r.base.semResponsavel;
        if(r.base.semResponsavel){ r.base.respNome = ""; r.base.respCpf = ""; r.base.respRg = ""; r.base.respsExtras = []; }
        r.erro = "";
        render();
        break;
      }

      case "renov-financeiro":
        state.renovacao.lancarFinanceiro = !state.renovacao.lancarFinanceiro;
        render();
        break;

      case "renov-gerar-contrato":
        state.renovacao.gerarContrato = !state.renovacao.gerarContrato;
        state.renovacao.erro = "";
        render();
        break;

      case "renov-salvar":
        await salvarRenovacao();
        break;

      case "renov-desfazer": {
        if(state.renovDesfazendo) break;
        const aluno = (state.instAlunos || []).find(a => a.id === el.dataset.aluno);
        const mat = (aluno?.matriculas || []).find(m => m.id === el.dataset.mat);
        const ult = mat?.renovacoes?.[mat.renovacoes.length - 1];
        if(!aluno || !mat || !ult) break;
        const aviso = `Excluir a última renovação de ${aluno.nome} (${mat.curso || "curso"}), feita em ${formatarDataBr(ult.em)}?\n\n`
          + `• A vigência volta para ${ult.de ? formatarDataBr(ult.de) : "a data anterior"}.\n`
          + `• O contrato renovado (PDF e backup) é apagado.\n`
          + (ult.competencias?.length ? `• As mensalidades lançadas nessa renovação que ainda estão pendentes e sem boleto anexado saem do Financeiro.` : `• As mensalidades não são mexidas (essa renovação não registrou quais lançou).`);
        if(!confirm(aviso)) break;
        state.renovDesfazendo = mat.id; state.renovDesfazErro = ""; state.renovDesfazMsg = "";
        render();
        try {
          const { mensRemovidas } = await desfazerRenovacao(aluno.id, mat.id);
          state.renovDesfazMsg = `Renovação excluída. Vigência de volta para ${ult.de ? formatarDataBr(ult.de) : "a data anterior"}.`
            + (mensRemovidas ? ` ${mensRemovidas} mensalidade(s) removida(s) do Financeiro.` : "");
        } catch(err){
          console.error("Erro ao desfazer renovação:", err);
          state.renovDesfazErro = `Não consegui excluir a renovação${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        }
        state.renovDesfazendo = "";
        render();
        break;
      }

      // ---- cópia dos contratos neste computador ----
      case "local-pasta-escolher": {
        const L = state.contratoLocal;
        try {
          const nome = await escolherPasta();
          L.msg = `Pasta “${nome}” escolhida. Os próximos contratos também serão gravados lá, numa subpasta por aluno.`;
        } catch(err){
          if(err?.name === "AbortError") break;   // fechou o seletor
          L.msg = err?.message === "sem-suporte"
            ? "Este navegador não deixa escolher uma pasta (use o Chrome ou o Edge). As cópias continuam guardadas no navegador."
            : `Não consegui usar essa pasta${err?.name ? ` (${err.name})` : ""}. Tente outra.`;
        }
        L.carregado = false;
        render();
        break;
      }

      case "local-pasta-liberar": {
        const L = state.contratoLocal;
        const ok = await prepararPasta();
        L.msg = ok ? "Acesso à pasta liberado." : "O navegador não liberou o acesso à pasta. Clique de novo e aceite o pedido.";
        L.carregado = false;
        render();
        break;
      }

      case "local-pasta-exportar": {
        const L = state.contratoLocal;
        const ok = await prepararPasta();
        if(!ok){ L.msg = "Escolha uma pasta (e libere o acesso) antes de copiar."; render(); break; }
        const r = await exportarTudoParaPasta();
        L.msg = `${r.gravados} arquivo(s) copiado(s) para a pasta${r.falhas ? `; ${r.falhas} não foram` : ""}.`;
        render();
        break;
      }

      case "local-pasta-remover": {
        await removerPasta();
        state.contratoLocal.msg = "Pasta desconectada. As cópias continuam no navegador.";
        state.contratoLocal.carregado = false;
        render();
        break;
      }

      case "local-baixar-todos": {
        const L = state.contratoLocal;
        const lista = await listarCopiasLocais();
        if(!lista.length){ L.msg = "Ainda não há cópias guardadas no navegador."; render(); break; }
        L.msg = `Baixando ${lista.length} arquivo(s)… se o navegador perguntar, permita vários downloads.`;
        render();
        for(const item of lista){ await baixarCopiaLocal(item.id); await new Promise(res => setTimeout(res, 350)); }
        break;
      }

      case "novo-curso-abrir":
        await abrirNovoCurso(el.dataset.id);
        break;

      case "abrir-contrato-modal": {
        // vindo de um "novo curso", começa um formulário limpo
        if(state.contrato.novoCurso) state.contrato = contratoEstadoInicial();
        const c = state.contrato;
        c.aberto = true;
        c.erro = "";
        c.resultadoAcessos = null;
        if(!c.cnpj){
          // Já chuta o CNPJ pela unidade aberta no sistema, pra secretaria
          // só confirmar (ou trocar, se for outro CNPJ da mesma cidade).
          const nomeEscola = (state.data.escolas?.[state.escolaSelecionadaId]?.nome || "").toLowerCase();
          const preferido = nomeEscola.includes("prata") ? "46.616.889/0001-37"
            : nomeEscola.includes("salto") ? "49.080.272/0001-38" : "";
          if(preferido) contratoAplicarEmpresa(c, preferido);
        }
        if(!c.dataAssinatura) c.dataAssinatura = dataDeHojeISO();
        contratoRecalcular(c);
        contratoSugerirAcessos(c, emailsUsadosDaUnidade());
        render();
        // alunos e responsáveis já cadastrados: servem pro atalho de
        // preencher o nome e pra não duplicar cadastro na hora de gerar
        garantirPessoasDaUnidade();
        break;
      }

      case "fechar-contrato-modal":
        // o rascunho do contrato normal é mantido; o de "novo curso" não
        if(state.contrato.novoCurso){ state.contrato = contratoEstadoInicial(); }
        else { state.contrato.aberto = false; state.contrato.erro = ""; }
        render();
        break;

      case "contrato-sem-responsavel":
        state.contrato.semResponsavel = !state.contrato.semResponsavel;
        contratoSugerirAcessos(state.contrato, emailsUsadosDaUnidade());
        render();
        break;

      case "contrato-segundo-aluno":
        state.contrato.segundoAluno = !state.contrato.segundoAluno;
        contratoSugerirAcessos(state.contrato, emailsUsadosDaUnidade());
        render();
        break;

      case "contrato-gerar-outro-login": {
        const c = state.contrato;
        const quem = el.dataset.quem;
        // guarda o login atual como "ocupado" e pede o próximo da fila,
        // junto com uma senha nova
        if(quem === "aluno2"){
          const usados = [...emailsUsadosDaUnidade(), c.emailAluno2, c.emailAluno];
          c.emailAluno2 = "";
          c.senhaAluno2 = senhaProvisoria();
          contratoSugerirAcessos(c, usados);
        } else if(quem === "aluno"){
          const usados = [...emailsUsadosDaUnidade(), c.emailAluno];
          c.emailAluno = "";
          c.senhaAluno = senhaProvisoria();
          contratoSugerirAcessos(c, usados);
        } else {
          const usados = [...emailsUsadosDaUnidade(), c.emailResp];
          c.emailResp = "";
          c.senhaResp = senhaProvisoria();
          contratoSugerirAcessos(c, usados);
        }
        render();
        break;
      }

      case "contrato-criar-acessos":
        state.contrato.criarAcessos = !state.contrato.criarAcessos;
        contratoSugerirAcessos(state.contrato, emailsUsadosDaUnidade());
        render();
        break;

      case "contrato-dia": {
        const dia = el.dataset.dia;
        const dias = state.contrato.dias;
        state.contrato.dias = dias.includes(dia)
          ? dias.filter(d => d !== dia)
          // mantém sempre na ordem da semana, pra sair "terça-feira e quinta-feira"
          : [...dias, dia].sort((a, b) => DIAS_SEMANA_ORDEM.indexOf(a) - DIAS_SEMANA_ORDEM.indexOf(b));
        render();
        break;
      }

      case "contrato-gerar": {
        const c = state.contrato;
        contratoRecalcular(c);
        const problema = contratoValidar(c);
        if(problema){
          c.erro = problema;
          render();
          break;
        }
        // A janela precisa abrir no clique, antes de qualquer await, senão
        // o navegador entende como pop-up e bloqueia.
        const abriu = abrirContratoParaImpressao(c);
        prepararPasta().catch(() => false);   // pede acesso à pasta de cópias enquanto o clique vale (sem esperar)
        if(!abriu){
          c.erro = "O navegador bloqueou a janela do contrato. Libere os pop-ups deste site e tente de novo.";
          render();
          break;
        }
        c.erro = "";
        state.instituicaoMensagem = `Contrato de ${contratoNomesAlunos(c)} gerado. Confira na aba que abriu e mande imprimir.`;

        // Backup automático: guarda uma cópia do contrato no sistema. Se falhar,
        // o contrato aberto continua valendo — só avisa que a cópia não ficou.
        try {
          await salvarBackupContratoGerado(c);
          state.instituicaoMensagem += " Uma cópia ficou guardada no backup.";
        } catch(err){
          console.error("Erro ao guardar o backup do contrato:", err);
          state.instituicaoMensagem += " ATENÇÃO: não consegui guardar a cópia de backup — salve o PDF na aba que abriu.";
        }

        // Cópia em PDF neste computador (navegador + pasta), em segundo plano.
        {
          const copiaParaLocal = JSON.parse(JSON.stringify(c));
          salvarCopiaLocalDoContratoGerado(copiaParaLocal).then(txt => {
            if(txt){ state.instituicaoMensagem = `${state.instituicaoMensagem || ""} ${txt}`.trim(); render(); }
          });
        }

        if(!c.criarAcessos && !c.novoCurso){
          c.aberto = false;
          render();
          break;
        }

        c.salvandoAcessos = true;
        c.resultadoAcessos = null;
        if(!c.novoCurso) contratoSugerirAcessos(c, emailsUsadosDaUnidade());  // só completa o que estiver em branco
        render();
        try {
          c.resultadoAcessos = await criarCadastrosDoContrato(c);
          // lista de alunos muda, então força recarregar na próxima abertura
          state.instAlunos = null;
          state.instAlunosEscolaId = null;
          state.gestaoProfessores = null;
          state.gestaoEquipeEscolaId = null;
        } catch(err){
          console.error("Erro ao criar cadastros do contrato:", err);
          c.erro = mensagemErroAcessosContrato(err);
        } finally {
          c.salvandoAcessos = false;
          render();
          // recarrega alunos e responsáveis pra lista já refletir o novo
          // cadastro (e pra um segundo contrato não duplicar ninguém)
          garantirPessoasDaUnidade();
        }
        break;
      }

      case "generate-boleto":
        state.instituicaoMensagem = "Ação simulada — a integração de escrita com o banco entra na próxima etapa.";
        render();
        break;

      case "enviar-parabens":
        await enviarParabensComLogo({
          numero: el.dataset.numero, texto: el.dataset.texto,
          nome: el.dataset.nome, tipo: el.dataset.tipo,
        });
        break;
      case "abrir-aniv-msg": {
        const salvos = state.aniversarioMsgs || {};
        state.aniversarioMsgRascunho = {};
        TIPOS_MSG_ANIVERSARIO.forEach(t => {
          state.aniversarioMsgRascunho[t.key] = (typeof salvos[t.key] === "string" && salvos[t.key].trim()) ? salvos[t.key] : TEMPLATES_ANIVERSARIO_PADRAO[t.key];
        });
        state.aniversarioMsgErro = "";
        state.aniversarioMsgModalAberto = true;
        render();
        break;
      }
      case "fechar-aniv-msg":
        state.aniversarioMsgModalAberto = false;
        render();
        break;
      case "restaurar-aniv-msg":
        state.aniversarioMsgRascunho = { ...TEMPLATES_ANIVERSARIO_PADRAO };
        render();
        break;
      case "salvar-aniv-msg": {
        const escolaId = state.escolaSelecionadaId;
        const r = state.aniversarioMsgRascunho || {};
        const dados = {};
        TIPOS_MSG_ANIVERSARIO.forEach(t => {
          const v = String(r[t.key] || "").trim().slice(0, 800);
          // igual ao padrão = não grava (continua acompanhando o padrão)
          dados[t.key] = v === TEMPLATES_ANIVERSARIO_PADRAO[t.key] ? "" : v;
        });
        state.aniversarioMsgSalvando = true;
        state.aniversarioMsgErro = "";
        render();
        try {
          await setDoc(doc(db, "mensagensAniversario", escolaId), {
            ...dados, atualizadoEm: new Date().toISOString(), atualizadoPorId: state.authUser.uid,
          });
          state.aniversarioMsgs = dados;
          state.aniversarioMsgModalAberto = false;
          state.aniversarioAviso = "Mensagens salvas. Já valem para os próximos envios.";
        } catch(err){
          console.error("Erro ao salvar mensagens de aniversário:", err?.code, err);
          state.aniversarioMsgErro = err?.code === "permission-denied"
            ? "Sem permissão para salvar. Publique a regra de “mensagensAniversario” no Firestore."
            : "Não foi possível salvar agora. Tente de novo.";
        } finally {
          state.aniversarioMsgSalvando = false;
          render();
        }
        break;
      }

      case "toggle-manual-grupo":
        state.manuaisAbertos[el.dataset.key] = !state.manuaisAbertos[el.dataset.key];
        render();
        break;
      case "set-perfil-subtab":
        state.perfilSubTab = el.dataset.key;
        state.perfilSenhaErro = ""; state.perfilSenhaMensagem = "";
        state.fichaErro = ""; state.fichaMensagem = "";
        render();
        break;
      case "salvar-minha-ficha":
        await salvarMinhaFicha();
        break;
      case "salvar-ficha-aluno": {
        const alunoDaFicha = calAlunoAtual();
        if(alunoDaFicha) await salvarFichaDoAluno(alunoDaFicha, el.dataset.quem === "responsavel" ? "responsavel" : "aluno");
        break;
      }
      case "ciente-ficha-aluno": {
        const alunoDaFicha = calAlunoAtual();
        if(alunoDaFicha) await darCienciaFichaDoAluno(alunoDaFicha);
        break;
      }
      case "abrir-ficha-usuario":
        await abrirFichaUsuario(el.dataset.id, el.dataset.nome);
        break;
      case "fechar-ficha-usuario":
        state.fichaModalAberto = false;
        state.fichaModalDados = null;
        render();
        break;
      case "professor-abrir-ficha":
        state.professorTab = "perfil";
        state.perfilSubTab = "ficha";
        state.fichaForm = null; state.fichaErro = ""; state.fichaMensagem = "";
        render();
        break;
      case "professor-abrir-turma-modal":
        state.professorTurmaDetalheId = el.dataset.id;
        state.professorTurmaErro = "";
        render();
        break;
      case "professor-fechar-turma-modal":
        state.professorTurmaDetalheId = null;
        state.professorTurmaErro = "";
        render();
        break;
      case "professor-alternar-turma-ativa": {
        const id = el.dataset.id;
        const reativar = el.dataset.ativar === "1";
        const origem = reativar ? (state.data.professorTurmasInativas || []) : (state.data.professorTurmas || []);
        const turma = origem.find(x => x.id === id);
        if(!turma || state.professorTurmaTrocandoId) break;
        state.professorTurmaTrocandoId = id;
        state.professorTurmaErro = "";
        render();
        try {
          const agora = new Date().toISOString();
          const patch = {
            ativa: reativar,
            inativadaEm: reativar ? "" : agora,   // base para a limpeza automática de turmas inativas
            atividadeAtualizadaEm: agora,
            atividadeAtualizadaPorId: state.authUser.uid,
          };
          await updateDoc(doc(db, "turmas", id), patch);
          const atualizada = { ...turma, ...patch };
          if(reativar){
            state.data.professorTurmasInativas = (state.data.professorTurmasInativas || []).filter(x => x.id !== id);
            state.data.professorTurmas = [...(state.data.professorTurmas || []), atualizada];
          } else {
            state.data.professorTurmas = (state.data.professorTurmas || []).filter(x => x.id !== id);
            state.data.professorTurmasInativas = [...(state.data.professorTurmasInativas || []), atualizada];
            if(state.professorTurmaId === id) state.professorTurmaId = null;
          }
          state.professorTurmaConfirmId = null;
        } catch(err){
          state.professorTurmaErro = `Não foi possível ${reativar ? "reativar" : "desativar"} a turma${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.professorTurmaTrocandoId = null;
          render();
        }
        break;
      }
      case "professor-toggle-turma":
        state.professorTurmaDetalheId = state.professorTurmaDetalheId === el.dataset.id ? null : el.dataset.id;
        render();
        break;
      case "professor-abrir-turma-em": {
        state.professorTurmaDetalheId = null;   // fecha o pop-up da turma
        state.professorTurmaId = el.dataset.id;
        state.professorTab = el.dataset.tab === "avaliacoes" ? "avaliacoes" : "aulas";
        state.professorNotasSalvas = false;
        state.professorNotasErro = "";
        state.professorAtividadeEditandoId = null;
        state.professorAtividadeNome = "";
        state.professorAtividadeExcluirConfirmId = null;
        state.cal.diaAberto = null;
        const turma = professorTurmaAtual();
        render();
        if(turma) await Promise.all([carregarRegistroDoDia(turma), carregarAtividadesDaTurma(turma)]);
        break;
      }

      case "save-profile-name": {
        const nomeInformado = (state.perfilNomeInput || document.getElementById("profile-name-input")?.value || "").trim();
        state.perfilNomeErro = "";
        if(!nomeInformado){
          state.perfilNomeErro = "Digite seu nome completo.";
          render();
          break;
        }
        state.perfilNomeSalvando = true;
        render();
        try {
          await updateDoc(doc(db, "usuarios", state.authUser.uid), { nome: nomeInformado });
          state.perfil = { ...state.perfil, nome: nomeInformado };
          state.perfilNomeInput = "";
        } catch(err){
          state.perfilNomeErro = "Não foi possível salvar seu nome agora. Tente de novo.";
        } finally {
          state.perfilNomeSalvando = false;
          render();
        }
        break;
      }

      /* ---------- Senhas & acessos (Gestão) ---------- */

      case "abrir-acesso-usuario": {
        const tipo = el.dataset.tipo;
        const docId = el.dataset.id;
        let uid = el.dataset.uid || null;
        let email = el.dataset.email || "";

        // Cadastros antigos de aluno não guardavam o uid/e-mail no próprio
        // documento — tenta descobrir antes de abrir, pra tela já vir com
        // as opções certas.
        if(tipo === "aluno" && !uid){
          const aluno = (state.instAlunos || []).find(a => a.id === docId);
          uid = aluno?.uid || await descobrirUidDoAluno(docId) || null;
          if(!email) email = aluno?.email || "";
        }

        state.acessoModalAberto = true;
        state.acessoTipo = tipo;
        state.acessoDocId = docId;
        state.acessoUid = uid;
        state.acessoNome = el.dataset.nome || "";
        state.acessoEmail = email;
        state.acessoErro = "";
        state.acessoMensagem = "";
        state.acessoConfirmandoExclusao = el.dataset.excluir === "1";
        state.acessoSenhaSugerida = "";
        if(!uid && el.dataset.excluir !== "1" && (tipo === "aluno" || tipo === "responsavel")){
          const dominio = tipo === "aluno" ? DOMINIO_ALUNO : DOMINIO_RESPONSAVEL;
          if(!email) state.acessoEmail = escolherEmailLivre(state.acessoNome, dominio, emailsUsadosDaUnidade());
          state.acessoSenhaSugerida = senhaProvisoria();
        }
        // Abrir o gerenciador de acesso a partir da ficha do aluno fecha a
        // ficha — dois modais empilhados só atrapalham no celular.
        if(tipo === "aluno") state.alunoDetalheId = null;
        render();
        break;
      }

      case "fechar-acesso-modal":
        state.acessoModalAberto = false;
        state.acessoConfirmandoExclusao = false;
        state.acessoErro = "";
        state.acessoMensagem = "";
        render();
        break;

      case "definir-senha-acesso": {
        const senha = document.getElementById("acesso-nova-senha")?.value || "";
        state.acessoErro = "";
        state.acessoMensagem = "";
        if(senha.length < 6){
          state.acessoErro = "A senha precisa ter pelo menos 6 caracteres.";
          render();
          break;
        }
        if(!state.acessoUid){
          state.acessoErro = "Não encontramos o login desta pessoa. Use o link por e-mail ou recadastre o acesso.";
          render();
          break;
        }
        state.acessoDefinindoSenha = true;
        render();
        try {
          await definirSenhaDeOutroUsuario(state.acessoUid, senha);
          if(state.acessoTipo === "aluno" || state.acessoTipo === "responsavel"){
            await guardarCredencial({
              uid: state.acessoUid, tipo: state.acessoTipo, nome: state.acessoNome, email: state.acessoEmail,
              senha, escolaId: state.escolaSelecionadaId, docId: state.acessoDocId,
            });
          }
          state.acessoMensagem = `Senha de ${state.acessoNome} alterada. Entregue a nova senha para a pessoa.`;
        } catch(err){
          state.acessoErro = mensagemErroAdmin(err);
        } finally {
          state.acessoDefinindoSenha = false;
          render();
        }
        break;
      }

      case "criar-login-acesso": {
        const email = (document.getElementById("acesso-email")?.value || "").trim();
        const senha = document.getElementById("acesso-nova-senha")?.value || "";
        state.acessoErro = "";
        state.acessoMensagem = "";
        if(!email || senha.length < 6){
          state.acessoErro = "Preencha o e-mail e uma senha de pelo menos 6 caracteres.";
          render();
          break;
        }
        if(state.acessoTipo !== "responsavel" && state.acessoTipo !== "aluno"){
          state.acessoErro = "Por enquanto só dá pra criar acesso de aluno e responsável por aqui. Para professor, use Gestão > Criar cadastro.";
          render();
          break;
        }
        const ehAlunoAcesso = state.acessoTipo === "aluno";
        const pessoaAcesso = ehAlunoAcesso
          ? (state.instAlunos || []).find(a => a.id === state.acessoDocId)
          : (state.gestaoResponsaveis || []).find(r => r.id === state.acessoDocId);
        if(!pessoaAcesso){
          state.acessoErro = "Cadastro não encontrado. Feche e abra a lista de novo.";
          render();
          break;
        }
        state.acessoCriandoLogin = true;
        render();
        try {
          let emailFinalAcesso = email;
          let uid;
          if(ehAlunoAcesso){
            const r = await criarLoginParaAluno(pessoaAcesso, [email], senha);
            uid = r.uid; emailFinalAcesso = r.email;
          } else {
            uid = await criarLoginParaResponsavel(pessoaAcesso, email, senha);
          }
          pessoaAcesso.uid = uid;
          pessoaAcesso.email = emailFinalAcesso;
          state.acessoUid = uid;
          state.acessoEmail = emailFinalAcesso;
          state.acessoSenhaSugerida = "";
          state.acessoMensagem = `Acesso criado. ${pessoaAcesso.nome} entra com ${emailFinalAcesso} e a senha ${senha}. Ela fica guardada na aba Senhas e login.`;
        } catch(err){
          state.acessoErro = err?.code?.startsWith("auth/")
            ? mensagemErroFirebase(err.code)
            : `Não foi possível criar o acesso agora${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.acessoCriandoLogin = false;
          render();
        }
        break;
      }

      case "iniciar-exclusao-acesso":
        state.acessoConfirmandoExclusao = true;
        state.acessoErro = "";
        state.acessoMensagem = "";
        render();
        break;

      case "cancelar-exclusao-acesso":
        state.acessoConfirmandoExclusao = false;
        render();
        break;

      case "confirmar-exclusao-acesso": {
        const escolaId = state.escolaSelecionadaId;
        if(!escolaId) break;
        state.acessoExcluindo = true;
        state.acessoErro = "";
        render();
        try {
          if(state.acessoTipo === "aluno"){
            const aluno = (state.instAlunos || []).find(a => a.id === state.acessoDocId);
            if(!aluno) throw new Error("aluno-nao-encontrado");
            await excluirAlunoDaInstituicao(aluno, escolaId);
          } else if(state.acessoTipo === "professor"){
            await excluirProfessorDaEscola(state.acessoDocId, escolaId);
            await carregarEquipeDaEscola(escolaId);
          } else if(state.acessoTipo === "responsavel"){
            const responsavel = (state.gestaoResponsaveis || []).find(r => r.id === state.acessoDocId);
            if(!responsavel) throw new Error("responsavel-nao-encontrado");
            await excluirResponsavelDaEscola(responsavel);
            await carregarEquipeDaEscola(escolaId);
          }
          state.instituicaoMensagem = `${state.acessoNome} foi excluído(a) desta unidade.`;
          state.acessoModalAberto = false;
          state.acessoConfirmandoExclusao = false;
        } catch(err){
          state.acessoErro = `Não foi possível excluir agora${err.code ? ` (${err.code})` : ""}. Tente de novo.`;
        } finally {
          state.acessoExcluindo = false;
          render();
        }
        break;
      }

      case "trocar-minha-senha": {
        const atual = document.getElementById("perfil-senha-atual")?.value || "";
        const nova = document.getElementById("perfil-senha-nova")?.value || "";
        const confirma = document.getElementById("perfil-senha-confirma")?.value || "";
        state.perfilSenhaErro = "";
        state.perfilSenhaMensagem = "";
        if(!atual || !nova){
          state.perfilSenhaErro = "Preencha a senha atual e a nova.";
          render();
          break;
        }
        if(nova.length < 6){
          state.perfilSenhaErro = "A nova senha precisa ter pelo menos 6 caracteres.";
          render();
          break;
        }
        if(nova !== confirma){
          state.perfilSenhaErro = "A confirmação não bate com a nova senha.";
          render();
          break;
        }
        const usuario = auth.currentUser;
        if(!usuario?.email){
          state.perfilSenhaErro = "Sua sessão expirou. Saia e entre de novo.";
          render();
          break;
        }
        state.perfilSenhaTrocando = true;
        render();
        try {
          // O Firebase exige confirmar a senha atual antes de trocar
          // (reautenticação) — é o que impede alguém de mudar a senha
          // numa sessão deixada aberta.
          await reauthenticateWithCredential(usuario, EmailAuthProvider.credential(usuario.email, atual));
          await updatePassword(usuario, nova);
          state.perfilSenhaMensagem = "Senha alterada. Use a nova senha no próximo login.";
        } catch(err){
          state.perfilSenhaErro = err?.code === "auth/wrong-password" || err?.code === "auth/invalid-credential"
            ? "A senha atual está incorreta."
            : mensagemErroFirebase(err?.code);
        } finally {
          state.perfilSenhaTrocando = false;
          render();
        }
        break;
      }

      case "toggle-mobile-menu":
        state.mobileMenuOpen = !state.mobileMenuOpen; render();
        break;
      case "close-mobile-menu":
        state.mobileMenuOpen = false; render();
        break;

      case "forgot-password": {
        state.loginErro = "";
        state.loginAviso = "Entre em contato com a secretaria para a alteração de senha.";
        render();
        break;
      }

      case "contact-secretaria":
        state.secretariaModalOpen = true;
        render();
        break;

      case "close-secretaria-modal":
        state.secretariaModalOpen = false;
        render();
        break;

      case "whatsapp-secretaria": {
        const escola = SECRETARIA_WHATSAPP.find(e => e.id === el.dataset.escola);
        if(escola){
          window.open(whatsappLink(escola.numero), "_blank", "noopener");
        }
        state.secretariaModalOpen = false;
        render();
        break;
      }

      case "gerar-idaluno-pendentes": {
        if(state.gerandoIdAluno) break;
        const pendentes = (state.instAlunos || []).filter(a => !a.idAluno);
        if(pendentes.length === 0) break;
        state.gerandoIdAluno = true;
        state.instituicaoErro = "";
        state.instituicaoMensagem = "";
        render();
        let feitos = 0;
        try {
          // Um de cada vez (não em paralelo) pra não gerar dois alunos
          // brigando pelo mesmo número no contador.
          for(const aluno of pendentes){
            const idAluno = await proximoIdAluno();
            await updateDoc(doc(db, "alunos", aluno.id), { idAluno });
            aluno.idAluno = idAluno;   // reflete na lista já carregada, sem precisar recarregar
            feitos++;
          }
          state.instituicaoMensagem = `IDALUNO gerado para ${feitos} ${feitos === 1 ? "aluno" : "alunos"}.`;
        } catch(err){
          console.error("Erro ao gerar IDALUNO:", err);
          state.instituicaoErro = feitos > 0
            ? `Gerei o IDALUNO de ${feitos} aluno(s) antes de dar erro. Toque em "Gerar IDALUNO" de novo pra continuar os que faltam.`
            : "Não consegui gerar o IDALUNO agora. Tente de novo.";
        } finally {
          state.gerandoIdAluno = false;
          render();
        }
        break;
      }

      case "abrir-aluno": {
        const id = el.dataset.id;
        const aluno = (state.instAlunos || []).find(a => a.id === id);
        state.alunoDetalheId = id;
        state.alunoModalAba = "dados";
        state.alunoLoginConfirmando = false;
        state.alunoDetalheNomeInput = aluno ? (aluno.nome || "") : "";
        state.alunoDetalheContatoInput = aluno ? (aluno.contato || "") : "";
        state.alunoDetalheNascimentoInput = aluno ? (aluno.nascimento || "") : "";
        state.alunoDetalheSexoInput = aluno ? (aluno.sexo || "") : "";
        state.alunoSitSituacao = aluno ? aluno.situacao : "ativo";
        state.alunoSitMatricula = aluno ? (aluno.matriculadoEm || "") : "";
        state.alunoSitData = aluno ? (aluno.situacaoEm || "") : "";
        state.alunoSitMotivo = aluno ? (aluno.motivoSaida || "") : "";
        state.alunoSitErro = "";
        state.alunoSitMensagem = "";
        state.alunoDetalheErro = "";
        state.alunoDetalheMensagem = "";
        state.alunoExcluirConfirmando = false;
        state.alunoCancelConfirmando = false;
        state.alunoCancelMotivo = "";
        state.alunoFinCompetencia = "";
        state.alunoFinValor = "";
        state.alunoFinVencimento = "";
        state.alunoFinForma = "boleto";
        state.alunoFinPixTipo = "copiaCola";
        state.alunoFinBoletoComPix = false;
        state.alunoFinLinkCartao = "";
        state.alunoFinPix = "";
        state.alunoFinCodigoBarras = "";
        state.alunoFinBoletoArquivo = null;
        state.alunoFinBoletoLendo = false;
        state.alunoFinErro = "";
        state.alunoFinMensagem = "";
        state.alunoRespVinculados = null;
        state.alunoRespNome = "";
        state.alunoRespContato = "";
        state.alunoRespErro = "";
        state.alunoRespMensagem = "";
        state.alunoTurmaSelecionada = "";
        state.alunoTurmaErro = "";
        state.alunoTurmaMensagem = "";
        state.contratoUpMsg = "";
        state.contratoUpErro = "";
        render();
        garantirTurmasDaUnidade();
        carregarResponsaveisDoAluno(id);
        carregarContratosDaEscola(state.escolaSelecionadaId);
        break;
      }

      case "aluno-modal-aba": {
        state.alunoModalAba = el.dataset.aba || "dados";
        state.alunoExcluirConfirmando = false;
        state.alunoCancelConfirmando = false;
        state.alunoLoginConfirmando = false;
        render();
        const corpoAba = document.querySelector(".aluno-modal-corpo");
        if(corpoAba) corpoAba.scrollTop = 0;
        break;
      }

      case "fechar-aluno-modal":
        state.alunoDetalheId = null;
        state.alunoExcluirConfirmando = false;
        state.alunoCancelConfirmando = false;
        render();
        break;

      case "salvar-aluno-contato": {
        const aluno = (state.instAlunos || []).find(a => a.id === state.alunoDetalheId);
        if(!aluno) break;
        const nomeNovo = (document.getElementById("aluno-detalhe-nome")?.value || "").trim().replace(/\s+/g, " ");
        const contato = (document.getElementById("aluno-detalhe-contato")?.value || "").trim();
        const nascimento = (document.getElementById("aluno-detalhe-nascimento")?.value || "").trim();
        const sexo = document.getElementById("aluno-detalhe-sexo")?.value || "";
        state.alunoDetalheErro = "";
        state.alunoDetalheMensagem = "";
        if(!nomeNovo){
          state.alunoDetalheErro = "O nome do aluno não pode ficar vazio.";
          render();
          break;
        }
        state.alunoDetalheSalvandoContato = true;
        render();
        try {
          const nomeAntigo = aluno.nome;
          const mudouNome = nomeNovo !== nomeAntigo;
          await updateDoc(doc(db, "alunos", aluno.id), { nome: nomeNovo, contato, nascimento, sexo });
          if(mudouNome) await propagarNovoNomeDoAluno(aluno, nomeAntigo, nomeNovo);
          aluno.nome = nomeNovo;
          aluno.contato = contato;
          aluno.nascimento = nascimento;
          aluno.sexo = sexo;
          state.alunoDetalheNomeInput = nomeNovo;
          state.alunoDetalheContatoInput = contato;
          state.alunoDetalheNascimentoInput = nascimento;
          state.alunoDetalheSexoInput = sexo;
          state.alunoDetalheMensagem = "Cadastro atualizado.";
        } catch(err){
          state.alunoDetalheErro = "Não foi possível salvar agora. Tente de novo.";
        } finally {
          state.alunoDetalheSalvandoContato = false;
          render();
        }
        break;
      }

      case "enviar-acesso-gerado": {
        const ag = state.acessoGerado;
        if(!ag) break;
        const ehResp = ag.role === "responsavel";
        const acesso = { email: ag.email, senha: ag.senha };
        const texto = ehResp
          ? MENSAGEM_ACESSO.paraResponsavel(primeiroNome(ag.nome), ag.nomeAluno || "seu filho(a)", linkDoApp(), acesso.email, acesso.senha)
          : MENSAGEM_ACESSO.paraAluno(primeiroNome(ag.nome), linkDoApp(), acesso.email, acesso.senha);
        const via = el.dataset.via;
        if(via === "whatsapp"){
          const numeroAcesso = telefoneValido(ag.contato);
          const linkAcesso = numeroAcesso
            ? whatsappLinkComTexto(numeroAcesso, texto)
            : whatsappLinkComTexto("", texto);   // sem número: o WhatsApp deixa escolher o contato
          window.open(linkAcesso, "_blank", "noopener");
          marcarAcessoEnviado(ag);
        } else if(via === "email"){
          marcarAcessoEnviado(ag);
          window.location.href = `mailto:${encodeURIComponent(ag.contato)}?subject=${encodeURIComponent("Seu acesso ao Educa+")}&body=${encodeURIComponent(texto)}`;
        } else {
          try {
            await navigator.clipboard.writeText(texto);
            state.instituicaoMensagem = "Mensagem de acesso copiada.";
            marcarAcessoEnviado(ag);
          } catch(_e){
            state.instituicaoErro = "Não consegui copiar. Selecione e copie o login e a senha mostrados no aviso.";
          }
          render();
        }
        break;
      }

      case "gerar-senha-novo-usuario": {
        state.novoUsuarioSenha = senhaProvisoria();
        const campoSenhaNovo = document.getElementById("new-user-senha");
        if(campoSenhaNovo) campoSenhaNovo.value = state.novoUsuarioSenha;
        break;
      }

      case "gerar-acesso-novo-usuario":
        sugerirAcessoNovoUsuario({ novoLogin: true });
        render();
        break;

      case "fechar-acesso-gerado":
        state.acessoGerado = null;
        render();
        break;

      case "remover-login-recreacao":
        state.removerLoginConfirmando = true;
        render();
        break;

      case "cancelar-remover-login-recreacao":
        state.removerLoginConfirmando = false;
        render();
        break;

      case "confirmar-remover-login-recreacao": {
        const alvo = alunosRecreacaoComLogin();
        state.removerLoginRodando = true;
        state.instituicaoErro = "";
        state.instituicaoMensagem = "";
        render();
        let feitos = 0, falhas = 0;
        for(const a of alvo){
          try { await removerLoginDoAluno(a); feitos++; }
          catch(err){ console.error("Erro ao remover login de", a.nome, err); falhas++; }
        }
        state.removerLoginRodando = false;
        state.removerLoginConfirmando = false;
        state.instituicaoMensagem = `Login removido de ${feitos} ${feitos === 1 ? "aluno" : "alunos"} da Recreação.`;
        if(falhas) state.instituicaoErro = `${falhas} ${falhas === 1 ? "aluno não pôde" : "alunos não puderam"} ser atualizado(s). Se o cadastro for antigo, publique a Cloud Function removerLoginAluno (pasta functions) e tente de novo.`;
        render();
        break;
      }

      case "remover-login-aluno":
        state.alunoLoginConfirmando = true;
        render();
        break;

      case "cancelar-remover-login-aluno":
        state.alunoLoginConfirmando = false;
        render();
        break;

      case "confirmar-remover-login-aluno": {
        const aluno = (state.instAlunos || []).find(a => a.id === state.alunoDetalheId);
        if(!aluno) break;
        state.alunoDetalheErro = "";
        state.alunoDetalheMensagem = "";
        try {
          await removerLoginDoAluno(aluno);
          state.alunoDetalheMensagem = "Login removido. O cadastro do aluno continua.";
        } catch(err){
          state.alunoDetalheErro = `Não foi possível remover o login agora${err?.code ? ` (${err.code})` : ""}.`;
        }
        state.alunoLoginConfirmando = false;
        render();
        break;
      }

      case "copiar-texto": {
        const texto = el.dataset.copiar || "";
        if(!texto) break;
        try {
          if(navigator.clipboard && navigator.clipboard.writeText){
            await navigator.clipboard.writeText(texto);
          } else {
            const area = document.createElement("textarea");
            area.value = texto;
            area.style.position = "fixed";
            area.style.opacity = "0";
            document.body.appendChild(area);
            area.select();
            document.execCommand("copy");
            document.body.removeChild(area);
          }
          const original = el.textContent;
          el.textContent = "Copiado!";
          setTimeout(() => { el.textContent = original; }, 1500);
        } catch(err){
          console.error("Não consegui copiar:", err);
        }
        break;
      }

      /* ---------- Financeiro (sub-aba "Lançar cobrança") ----------
         Mesmo lançamento de cobrança da ficha do aluno, só que escolhendo
         o aluno por um <select>, pra não precisar abrir a ficha primeiro. */
      case "lancar-fin-cobranca": {
        const alunoId = state.finCobrancaAlunoId;
        const aluno = (state.instAlunos || []).find(a => a.id === alunoId);
        const competencia = (document.getElementById("fin-cobranca-competencia")?.value || "").trim();
        const valorTexto = (document.getElementById("fin-cobranca-valor")?.value || "").trim();
        const vencimento = (document.getElementById("fin-cobranca-vencimento")?.value || "").trim();
        const valor = Number(valorTexto.replace(",", "."));
        const forma = state.finCobrancaForma || "boleto";
        const pixTipoEscolhido = state.finCobrancaPixTipo || "copiaCola";
        state.finCobrancaErro = "";
        state.finCobrancaMensagem = "";
        if(!aluno){
          state.finCobrancaErro = "Escolha o aluno.";
          render();
          break;
        }
        if(!competencia || !vencimento || !valorTexto || !(valor > 0)){
          state.finCobrancaErro = "Preencha mês, valor e vencimento da cobrança.";
          render();
          break;
        }
        state.finCobrancaSalvando = true;
        render();
        try {
          // só guarda o Pix/boleto/link do jeito que combina com a forma
          // escolhida, pra não carregar algo digitado antes de trocar de
          // forma e esquecido no campo.
          //   pix    → copia-e-cola só se o tipo escolhido for esse (na
          //            "chave da escola" não há código pra guardar)
          //   boleto → o Pix copia-e-cola só entra se a secretaria marcou
          //            "incluir também"
          const incluiPix = forma === "pix" || (forma === "boleto" && state.finCobrancaBoletoComPix);
          const pixTipo = forma === "pix" ? pixTipoEscolhido : (incluiPix ? "copiaCola" : "");
          const pixCopiaCola = incluiPix && pixTipo === "copiaCola" ? state.finCobrancaPix.trim() : "";
          const nova = normalizeMensalidade({
            competencia, valor, vencimento, status: "pendente",
            criadoEm: dataDeHojeISO(),
            formaPagamento: forma,
            pixTipo,
            pixCopiaCola,
            codigoBarras: forma === "boleto" ? state.finCobrancaCodigoBarras.trim() : "",
            boletoPdfNome: forma === "boleto" ? (state.finCobrancaBoletoArquivo?.nome || "") : "",
            boletoPdfDados: forma === "boleto" ? (state.finCobrancaBoletoArquivo?.dados || "") : "",
            linkPagamento: forma === "cartao" ? state.finCobrancaLinkCartao.trim() : "",
          });
          const mensalidades = [...(aluno.financeiro.mensalidades || []), nova];
          await updateDoc(doc(db, "alunos", aluno.id), { "financeiro.mensalidades": mensalidades });
          aluno.financeiro.mensalidades = mensalidades;
          state.finCobrancaMensagem = `Cobrança lançada para ${aluno.nome}.`;
          state.finCobrancaAlunoId = "";
          state.finCobrancaBusca = "";
          state.finCobrancaCompetencia = competenciaAtual();
          state.finCobrancaValor = "";
          state.finCobrancaVencimento = "";
          state.finCobrancaForma = "boleto";
          state.finCobrancaPixTipo = "copiaCola";
          state.finCobrancaBoletoComPix = false;
          state.finCobrancaLinkCartao = "";
          state.finCobrancaPix = "";
          state.finCobrancaCodigoBarras = "";
          state.finCobrancaBoletoArquivo = null;
        } catch(err){
          state.finCobrancaErro = "Não foi possível lançar a cobrança agora. Tente de novo.";
        } finally {
          state.finCobrancaSalvando = false;
          render();
        }
        break;
      }

      /* ---------- Financeiro > Lançar cobrança > Importar carnê ---------- */
      case "remover-fin-carne-item": {
        const i = Number(el.dataset.i);
        const lista = state.finCarneBoletos || [];
        if(!Number.isInteger(i) || i < 0 || i >= lista.length) break;
        lista.splice(i, 1);
        state.finCarneErro = "";
        if(!lista.length){
          state.finCarneBoletos = null;
          state.finCarneArquivo = null;
          state.finCarneAvisos = [];
        }
        render();
        break;
      }

      case "fin-excluir-cobranca": {
        const aluno = (state.instAlunos || []).find(a => a.id === el.dataset.alunoId);
        const alvo = aluno && (aluno.financeiro.mensalidades || []).find(m => m.id === el.dataset.mensId);
        if(!alvo || state.finStatusSalvandoId) break;
        const ok = window.confirm(`Excluir a cobrança de ${aluno.nome} (${competenciaLabel(alvo.competencia)}, ${formatarMoeda(alvo.valor)})? Essa ação não pode ser desfeita.`);
        if(!ok) break;
        state.finStatusSalvandoId = alvo.id;
        render();
        try {
          await excluirMensalidadeDoAluno(aluno, alvo);
        } catch(err){
          console.error("Erro ao excluir a cobrança:", err);
          window.alert("Não foi possível excluir a cobrança agora. Tente de novo.");
        } finally {
          state.finStatusSalvandoId = "";
          render();
        }
        break;
      }

      case "cancelar-fin-carne": {
        state.finCarneArquivo = null;
        state.finCarneBoletos = null;
        state.finCarneAvisos = [];
        state.finCarneErro = "";
        state.finCarneMensagem = "";
        render();
        break;
      }

      case "lancar-fin-carne": {
        const aluno = (state.instAlunos || []).find(a => a.id === state.finCobrancaAlunoId);
        const lista = state.finCarneBoletos || [];
        const arq = state.finCarneArquivo;
        state.finCarneErro = "";
        state.finCarneMensagem = "";
        if(!aluno){
          state.finCarneErro = "Escolha o aluno, acima.";
          render();
          break;
        }
        if(!lista.length || !arq){
          state.finCarneErro = "Escolha o PDF do carnê primeiro.";
          render();
          break;
        }
        const escolaId = aluno.escolaId || state.escolaSelecionadaId;
        state.finCarneSalvando = true;
        render();
        let arquivoSalvo = null;
        try {
          const existentes = aluno.financeiro.mensalidades || [];
          const jaLancados = new Set(existentes.map(m => m.codigoBarras).filter(Boolean));
          const aLancar = lista.filter(b => !jaLancados.has(b.codigoBarras));
          if(!aLancar.length){
            state.finCarneErro = "Todos os boletos desse carnê já estão lançados para esse aluno.";
          } else {
            arquivoSalvo = await salvarArquivoBoleto({ alunoId: aluno.id, escolaId, arquivo: arq });
            const hoje = dataDeHojeISO();
            const novas = aLancar.map(b => normalizeMensalidade({
              competencia: b.vencimento.slice(0, 7),
              valor: b.valor,
              vencimento: b.vencimento,
              status: "pendente",
              criadoEm: hoje,
              formaPagamento: "boleto",
              pixTipo: b.pix ? "copiaCola" : "",
              pixCopiaCola: b.pix || "",
              codigoBarras: b.codigoBarras,
              boletoPdfNome: arq.name || "carne.pdf",
              boletoArquivoId: arquivoSalvo.id,
              boletoArquivoPartes: arquivoSalvo.partes,
            }));
            const mensalidades = [...existentes, ...novas];
            await updateDoc(doc(db, "alunos", aluno.id), { "financeiro.mensalidades": mensalidades });
            aluno.financeiro.mensalidades = mensalidades;
            arquivoSalvo = null;   // gravou tudo: o PDF fica
            const ignoradas = lista.length - aLancar.length;
            state.finCarneMensagem = `Carnê lançado para ${aluno.nome}: ${novas.length} cobrança(s)${ignoradas ? ` (${ignoradas} já existia(m) e foi(ram) ignorada(s))` : ""}.`;
            state.finCarneArquivo = null;
            state.finCarneBoletos = null;
            state.finCarneAvisos = [];
            state.finCobrancaAlunoId = "";
            state.finCobrancaBusca = "";
          }
        } catch(err){
          console.error("Erro ao lançar o carnê:", err);
          state.finCarneErro = err?.code === "permission-denied"
            ? "O Firestore recusou gravar o carnê (permission-denied). Publique a regra de `boletosArquivos` (arquivo firestore-boletos.rules)."
            : "Não foi possível lançar o carnê agora. Tente de novo.";
          if(arquivoSalvo){
            try { await apagarArquivoBoleto(arquivoSalvo.id, arquivoSalvo.partes); } catch(e){ /* sobra de PDF não atrapalha */ }
          }
        } finally {
          state.finCarneSalvando = false;
          render();
        }
        break;
      }

      case "baixar-boleto-arquivo": {
        const arquivoId = el.dataset.arq;
        if(!arquivoId || state.boletoBaixando) break;
        state.boletoBaixando = arquivoId;
        render();
        try {
          await baixarArquivoBoleto(arquivoId, el.dataset.partes, el.dataset.nome);
        } catch(err){
          console.error("Erro ao baixar o PDF do boleto:", err);
          window.alert("Não consegui baixar o PDF agora. Tente de novo ou fale com a secretaria.");
        } finally {
          state.boletoBaixando = "";
          render();
        }
        break;
      }

      case "lancar-mensalidade": {
        const aluno = (state.instAlunos || []).find(a => a.id === state.alunoDetalheId);
        if(!aluno) break;
        const competencia = (document.getElementById("aluno-fin-competencia")?.value || "").trim();
        const valorTexto = (document.getElementById("aluno-fin-valor")?.value || "").trim();
        const vencimento = (document.getElementById("aluno-fin-vencimento")?.value || "").trim();
        const valor = Number(valorTexto.replace(",", "."));
        const forma = state.alunoFinForma || "boleto";
        const pixTipoEscolhido = state.alunoFinPixTipo || "copiaCola";
        state.alunoFinErro = "";
        state.alunoFinMensagem = "";
        if(!competencia || !vencimento || !valorTexto || !(valor > 0)){
          state.alunoFinErro = "Preencha mês, valor e vencimento da cobrança.";
          render();
          break;
        }
        state.alunoFinSalvando = true;
        render();
        try {
          const incluiPix = forma === "pix" || (forma === "boleto" && state.alunoFinBoletoComPix);
          const pixTipo = forma === "pix" ? pixTipoEscolhido : (incluiPix ? "copiaCola" : "");
          const pixCopiaCola = incluiPix && pixTipo === "copiaCola" ? state.alunoFinPix.trim() : "";
          const nova = normalizeMensalidade({
            competencia, valor, vencimento, status: "pendente",
            criadoEm: dataDeHojeISO(),
            formaPagamento: forma,
            pixTipo,
            pixCopiaCola,
            codigoBarras: forma === "boleto" ? state.alunoFinCodigoBarras.trim() : "",
            boletoPdfNome: forma === "boleto" ? (state.alunoFinBoletoArquivo?.nome || "") : "",
            boletoPdfDados: forma === "boleto" ? (state.alunoFinBoletoArquivo?.dados || "") : "",
            linkPagamento: forma === "cartao" ? state.alunoFinLinkCartao.trim() : "",
          });
          const mensalidades = [...(aluno.financeiro.mensalidades || []), nova];
          await updateDoc(doc(db, "alunos", aluno.id), { "financeiro.mensalidades": mensalidades });
          aluno.financeiro.mensalidades = mensalidades;
          state.alunoFinCompetencia = "";
          state.alunoFinValor = "";
          state.alunoFinVencimento = "";
          state.alunoFinForma = "boleto";
          state.alunoFinPixTipo = "copiaCola";
          state.alunoFinBoletoComPix = false;
          state.alunoFinLinkCartao = "";
          state.alunoFinPix = "";
          state.alunoFinCodigoBarras = "";
          state.alunoFinBoletoArquivo = null;
          state.alunoFinMensagem = "Cobrança lançada.";
        } catch(err){
          state.alunoFinErro = "Não foi possível lançar a cobrança agora. Tente de novo.";
        } finally {
          state.alunoFinSalvando = false;
          render();
        }
        break;
      }

      case "salvar-situacao-aluno": {
        const aluno = (state.instAlunos || []).find(a => a.id === state.alunoDetalheId);
        if(!aluno || state.alunoSitSalvando) break;
        const situacao = state.alunoSitSituacao;
        const naoAtivo = situacao !== "ativo";
        const dados = {
          situacao,
          matriculadoEm: (state.alunoSitMatricula || "").trim(),
          situacaoEm: naoAtivo ? ((state.alunoSitData || "").trim() || dataDeHojeISO()) : "",
          motivoSaida: naoAtivo ? (state.alunoSitMotivo || "").trim() : "",
        };
        state.alunoSitSalvando = true;
        state.alunoSitErro = "";
        state.alunoSitMensagem = "";
        render();
        try {
          const situacaoAntes = aluno.situacao;
          await updateDoc(doc(db, "alunos", aluno.id), dados);
          Object.assign(aluno, dados);
          state.alunoSitData = dados.situacaoEm;
          state.alunoSitMensagem = "Situação salva.";
          if(situacao === "cancelado" && situacaoAntes !== "cancelado"){
            // mesma regra do botão "Cancelar matrícula": sai da turma / desativa a turma VIP
            const r = await cancelarMatriculaDoAluno(aluno, { motivo: dados.motivoSaida, data: dados.situacaoEm });
            state.alunoSitMensagem = mensagemDeCancelamento(aluno, r);
          } else if(situacaoAntes === "cancelado" && situacao === "ativo"){
            const n = await reativarTurmasVipDoAluno(aluno);
            if(n) state.alunoSitMensagem = "Situação salva. A turma VIP dele foi reativada e voltou para o professor.";
          }
        } catch(err){
          state.alunoSitErro = `Não foi possível salvar a situação agora${err.code ? ` (${err.code})` : ""}. Tente de novo.`;
        } finally {
          state.alunoSitSalvando = false;
          render();
        }
        break;
      }

      case "set-est-periodo":
        state.estPeriodo = el.dataset.key;
        render();
        break;

      case "excluir-mensalidade": {
        const aluno = (state.instAlunos || []).find(a => a.id === state.alunoDetalheId);
        if(!aluno) break;
        const mensId = el.dataset.mensId;
        const alvo = (aluno.financeiro.mensalidades || []).find(m => m.id === mensId);
        if(!alvo) break;
        const ok = window.confirm(`Excluir a cobrança de ${competenciaLabel(alvo.competencia)} (${formatarMoeda(alvo.valor)})? Essa ação não pode ser desfeita.`);
        if(!ok) break;
        state.alunoFinSalvando = true;
        state.alunoFinErro = "";
        render();
        try {
          const mensalidades = (aluno.financeiro.mensalidades || []).filter(m => m.id !== mensId);
          await updateDoc(doc(db, "alunos", aluno.id), { "financeiro.mensalidades": mensalidades });
          aluno.financeiro.mensalidades = mensalidades;
          // carnê: o PDF é compartilhado pelas parcelas; só apaga quando nenhuma outra o usa
          if(alvo.boletoArquivoId && !mensalidades.some(m => m.boletoArquivoId === alvo.boletoArquivoId)){
            try { await apagarArquivoBoleto(alvo.boletoArquivoId, alvo.boletoArquivoPartes); }
            catch(e){ console.warn("Não consegui apagar o PDF do carnê:", e?.code || e); }
          }
          state.alunoFinMensagem = "Cobrança excluída.";
        } catch(err){
          state.alunoFinErro = "Não foi possível excluir a cobrança agora. Tente de novo.";
        } finally {
          state.alunoFinSalvando = false;
          render();
        }
        break;
      }

      case "iniciar-cancelamento-aluno":
        state.alunoCancelConfirmando = true;
        state.alunoCancelMotivo = "";
        render();
        break;

      case "desistir-cancelamento-aluno":
        state.alunoCancelConfirmando = false;
        render();
        break;

      case "confirmar-cancelamento-aluno": {
        const aluno = (state.instAlunos || []).find(a => a.id === state.alunoDetalheId);
        if(!aluno || state.alunoCancelando) break;
        state.alunoCancelando = true;
        state.alunoSitErro = "";
        state.alunoSitMensagem = "";
        render();
        try {
          const r = await cancelarMatriculaDoAluno(aluno, { motivo: state.alunoCancelMotivo });
          state.alunoSitSituacao = "cancelado";
          state.alunoSitData = aluno.situacaoEm;
          state.alunoSitMotivo = aluno.motivoSaida;
          state.alunoCancelConfirmando = false;
          state.alunoSitMensagem = mensagemDeCancelamento(aluno, r);
        } catch(err){
          console.error("Erro ao cancelar matrícula:", err);
          state.alunoSitErro = `Não foi possível cancelar a matrícula agora${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        } finally {
          state.alunoCancelando = false;
          render();
        }
        break;
      }

      case "alunos-toggle-cancelados":
        state.alunosMostrarCancelados = !state.alunosMostrarCancelados;
        render();
        break;

      // ---- contrato vencido sem renovação: cancela e encerra o cadastro ----
      case "renov-cancelar-aluno": {
        const aluno = (state.instAlunos || []).find(a => a.id === el.dataset.aluno);
        if(!aluno || state.renovCancelandoId) break;
        const ok = window.confirm(`${aluno.nome} não renovou o contrato?\n\nA matrícula será cancelada: ele sai de todas as turmas, deixa de entrar na chamada e some das listas.`);
        if(!ok) break;
        state.renovCancelandoId = aluno.id;
        render();
        try {
          const r = await cancelarMatriculaDoAluno(aluno, { motivo: "Contrato vencido sem renovação" });
          state.instituicaoMensagem = mensagemDeCancelamento(aluno, r);
        } catch(err){
          console.error("Erro ao cancelar por falta de renovação:", err);
          state.instituicaoMensagem = `Não foi possível cancelar ${aluno.nome} agora${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        } finally {
          state.renovCancelandoId = "";
          render();
        }
        break;
      }

      // ---- aviso de contratos vencendo ----
      case "aviso-venc-fechar":
        state.avisoVencDispensado = true;
        state.instituicaoMensagem = "";
        render();
        break;

      case "aviso-venc-ir":
        state.avisoVencDispensado = true;
        state.instituicaoMensagem = "";
        state.instTab = "contratos";
        state.contratosTab = "renovar";
        state.renovFiltro = "atencao";
        garantirPessoasDaUnidade();
        render();
        break;

      // ---- término do contrato ----
      case "termino-abrir":
        abrirTerminoModal(el.dataset.aluno, el.dataset.mat);
        break;

      case "termino-fechar":
        if(state.terminoModal.salvando) break;
        state.terminoModal = { ...state.terminoModal, aberto: false };
        render();
        break;

      case "termino-salvar": {
        const m = state.terminoModal;
        if(m.salvando) break;
        const curso = (m.curso || "").trim();
        if(!curso){ m.erro = "Informe o curso do contrato."; render(); break; }
        if(!m.termino || !contratoDataPlausivel(m.termino)){ m.erro = "Informe uma data de término válida."; render(); break; }
        m.salvando = true; m.erro = "";
        render();
        try {
          await definirTerminoDaMatricula(m.alunoId, m.matId, curso, m.termino);
          state.instituicaoMensagem = `Término de ${m.alunoNome} registrado: ${formatarDataBr(m.termino)}.`;
          state.terminoModal = { ...m, aberto: false, salvando: false };
        } catch(err){
          console.error("Erro ao registrar o término do contrato:", err);
          m.salvando = false;
          m.erro = `Não foi possível salvar agora${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        }
        render();
        break;
      }

      case "iniciar-exclusao-aluno":
        state.alunoExcluirConfirmando = true;
        render();
        break;

      case "cancelar-exclusao-aluno":
        state.alunoExcluirConfirmando = false;
        render();
        break;

      case "confirmar-exclusao-aluno": {
        const aluno = (state.instAlunos || []).find(a => a.id === state.alunoDetalheId);
        if(!aluno || !state.escolaSelecionadaId) break;
        await excluirAlunoDaInstituicao(aluno, state.escolaSelecionadaId);
        break;
      }

      case "adicionar-aluno-na-turma": {
        const aluno = (state.instAlunos || []).find(a => a.id === state.alunoDetalheId);
        if(!aluno) break;
        const turmaId = state.alunoTurmaSelecionada;
        state.alunoTurmaErro = "";
        state.alunoTurmaMensagem = "";
        if(!turmaId){
          state.alunoTurmaErro = "Escolha a turma primeiro.";
          render();
          break;
        }
        state.alunoTurmaSalvando = true;
        render();
        try {
          await vincularAlunoNaTurma(aluno.nome, turmaId);
          const turma = (state.instTurmas || []).find(t => t.id === turmaId);
          state.alunoTurmaMensagem = `${aluno.nome} agora está na turma ${turma?.nome || "escolhida"}.`;
          state.alunoTurmaSelecionada = "";
        } catch(err){
          console.error("Erro ao adicionar aluno na turma:", err);
          state.alunoTurmaErro = `Não foi possível adicionar à turma agora${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        } finally {
          state.alunoTurmaSalvando = false;
          render();
        }
        break;
      }

      case "remover-aluno-da-turma": {
        const aluno = (state.instAlunos || []).find(a => a.id === state.alunoDetalheId);
        const turmaId = el.dataset.turma;
        if(!aluno || !turmaId) break;
        state.alunoTurmaErro = "";
        state.alunoTurmaMensagem = "";
        state.alunoTurmaSalvando = true;
        render();
        try {
          await desvincularAlunoDaTurma(aluno.nome, turmaId);
          const turma = (state.instTurmas || []).find(t => t.id === turmaId);
          state.alunoTurmaMensagem = `${aluno.nome} saiu da turma ${turma?.nome || ""}.`.replace(" .", ".");
        } catch(err){
          console.error("Erro ao tirar aluno da turma:", err);
          state.alunoTurmaErro = `Não foi possível tirar da turma agora${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
        } finally {
          state.alunoTurmaSalvando = false;
          render();
        }
        break;
      }

      case "cadastrar-responsavel-do-aluno": {
        const alunoId = state.alunoDetalheId;
        if(!alunoId || !state.escolaSelecionadaId) break;
        const nome = (document.getElementById("aluno-resp-nome")?.value || "").trim();
        const contato = (document.getElementById("aluno-resp-contato")?.value || "").trim();
        state.alunoRespErro = "";
        state.alunoRespMensagem = "";
        if(!nome){
          state.alunoRespErro = "Digite o nome do responsável.";
          render();
          break;
        }
        state.alunoRespSalvando = true;
        render();
        try {
          await criarUsuarioNaInstituicao({
            role: "responsavel", nome, contato,
            parentesco: state.alunoRespParentesco,
            escolaId: state.escolaSelecionadaId,
            alunosIds: [alunoId],
          });
          state.alunoRespNome = "";
          state.alunoRespContato = "";
          state.alunoRespParentesco = "";
          state.alunoRespMensagem = `Responsável "${nome}" cadastrado e vinculado.`;
          await carregarResponsaveisDoAluno(alunoId);
        } catch(err){
          state.alunoRespErro = `Não foi possível cadastrar o responsável agora${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.alunoRespSalvando = false;
          render();
        }
        break;
      }

      case "abrir-professor-turmas": {
        const id = el.dataset.id;
        state.profTurmasModalAberto = true;
        state.profTurmasModalId = id;
        state.profTurmasModalNome = el.dataset.nome || "";
        state.profTurmasModalTurmas = null;
        state.profTurmasModalErro = "";
        state.profTurmasModalMensagem = "";
        state.novaTurmaNome = "";
        state.novaTurmaDisciplina = "";
        state.novaTurmaHorario = "";
        state.novaTurmaSala = "";
        state.novaTurmaAlunos = [];
        render();
        if(!state.gestaoAlunosEscola && state.escolaSelecionadaId) carregarAlunosParaVinculo(state.escolaSelecionadaId);
        carregarTurmasDoProfessorGestao(id);
        break;
      }

      // Abre o mesmo modal de turmas, mas sem professor pré-selecionado —
      // usado pelo botão "Criar turma" da aba "Turmas", já que uma
      // disciplina (ex.: Inglês) pode ter várias turmas, cada uma com
      // professor e horário diferentes.
      case "abrir-criar-turma": {
        state.profTurmasModalAberto = true;
        state.profTurmasModalId = null;
        state.profTurmasModalNome = "";
        state.profTurmasModalTurmas = null;
        state.profTurmasModalErro = "";
        state.profTurmasModalMensagem = "";
        state.novaTurmaNome = "";
        state.novaTurmaDisciplina = "";
        state.novaTurmaHorario = "";
        state.novaTurmaSala = "";
        state.novaTurmaAlunos = [];
        render();
        if(!state.gestaoAlunosEscola && state.escolaSelecionadaId) carregarAlunosParaVinculo(state.escolaSelecionadaId);
        if((state.gestaoProfessores === null || state.gestaoEquipeEscolaId !== state.escolaSelecionadaId)
          && !state.gestaoEquipeCarregando && state.escolaSelecionadaId){
          carregarEquipeDaEscola(state.escolaSelecionadaId);
        }
        break;
      }

      case "abrir-turma-detalhe": {
        state.turmaDetalheId = el.dataset.id;
        state.instTurmaExcluirConfirmId = null;
        state.instTurmaStatusErro = "";
        render();
        // nome do professor da turma (bloco "Professor da turma")
        if(state.escolaSelecionadaId && (state.gestaoProfessores === null || state.gestaoEquipeEscolaId !== state.escolaSelecionadaId) && !state.gestaoEquipeCarregando){
          carregarEquipeDaEscola(state.escolaSelecionadaId);
        }
        break;
      }

      case "abrir-arquivadas":
        state.arqAberto = true; state.arqLiberado = false; state.arqErro = "";
        state.arqVerId = null; state.arqConfirmaExcluirId = null;
        render();
        break;

      case "fechar-arquivadas":
        state.arqAberto = false; state.arqLiberado = false; state.arqErro = "";
        state.arqVerId = null; state.arqConfirmaExcluirId = null;
        render();
        break;

      case "arq-liberar": {
        const senha = document.getElementById("arq-senha")?.value || "";
        if(state.arqValidando) break;
        if(!senha){ state.arqErro = "Digite a sua senha."; render(); break; }
        state.arqValidando = true; state.arqErro = ""; render();
        try {
          const cred = EmailAuthProvider.credential(auth.currentUser.email, senha);
          await reauthenticateWithCredential(auth.currentUser, cred);
          state.arqLiberado = true;
        } catch(err){
          const c = err?.code || "";
          state.arqErro = c === "auth/too-many-requests" ? "Muitas tentativas. Aguarde um pouco e tente de novo."
            : ["auth/wrong-password", "auth/invalid-credential", "auth/invalid-login-credentials"].includes(c) ? "Senha incorreta."
            : `Não foi possível confirmar agora${c ? ` (${c})` : ""}.`;
        } finally {
          state.arqValidando = false;
          render();
        }
        break;
      }

      case "arq-ver":
        state.arqVerId = state.arqVerId === el.dataset.id ? null : el.dataset.id;
        render();
        break;

      case "arq-cancelar-excluir":
        state.arqConfirmaExcluirId = null;
        render();
        break;

      case "arq-desarquivar": {
        const id = el.dataset.id;
        const t = (state.instTurmasArquivadas || []).find(x => x.id === id);
        if(!t || state.arqTrabalhandoId) break;
        state.arqTrabalhandoId = id; state.arqErro = ""; render();
        try {
          const agora = new Date().toISOString();
          // volta como INATIVA (a secretaria reativa em Turmas); os 30 dias recomeçam
          const patch = {
            arquivada: false, arquivadaEm: "", arquivadaMotivo: "",
            ativa: false, inativadaEm: agora,
            semAlunosDesde: (t.alunos || []).length ? "" : agora,
            atividadeAtualizadaEm: agora, atividadeAtualizadaPorId: state.authUser.uid,
          };
          await updateDoc(doc(db, "turmas", id), patch);
          state.instTurmasArquivadas = (state.instTurmasArquivadas || []).filter(x => x.id !== id);
          state.instTurmas = [...(state.instTurmas || []), { ...t, ...patch }];
          state.arqVerId = null;
        } catch(err){
          state.arqErro = `Não foi possível desarquivar a turma${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.arqTrabalhandoId = null;
          render();
        }
        break;
      }

      case "arq-excluir": {
        const id = el.dataset.id;
        const t = (state.instTurmasArquivadas || []).find(x => x.id === id);
        if(!t || state.arqTrabalhandoId) break;
        if(state.arqConfirmaExcluirId !== id){ state.arqConfirmaExcluirId = id; render(); break; }
        state.arqTrabalhandoId = id; state.arqErro = ""; render();
        try {
          await deleteDoc(doc(db, "turmas", id));
          await apagarExcecoesDaTurma(t.escolaId, id);
          state.instTurmasArquivadas = (state.instTurmasArquivadas || []).filter(x => x.id !== id);
          state.arqVerId = null;
        } catch(err){
          state.arqErro = `Não foi possível excluir a turma${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.arqTrabalhandoId = null;
          state.arqConfirmaExcluirId = null;
          render();
        }
        break;
      }

      case "inst-cancelar-excluir-turma":
        state.instTurmaExcluirConfirmId = null;
        render();
        break;

      case "inst-excluir-turma": {
        const id = el.dataset.id;
        if(state.instTurmaExcluindoId) break;
        if(state.instTurmaExcluirConfirmId !== id){
          state.instTurmaExcluirConfirmId = id;
          render();
          break;
        }
        state.instTurmaExcluindoId = id;
        state.instTurmaStatusErro = "";
        render();
        try {
          await deleteDoc(doc(db, "turmas", id));
          state.instTurmas = (state.instTurmas || []).filter(x => x.id !== id);
          state.turmaDetalheId = null;
        } catch(err){
          state.instTurmaStatusErro = `Não foi possível excluir a turma${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.instTurmaExcluindoId = null;
          state.instTurmaExcluirConfirmId = null;
          render();
        }
        break;
      }

      case "fechar-turma-detalhe-modal":
        state.turmaDetalheId = null;
        render();
        break;

      case "fechar-professor-turmas-modal":
        state.profTurmasModalAberto = false;
        state.profTurmasModalId = null;
        render();
        break;

      case "toggle-turma-aluno": {
        const nome = el.dataset.nome;
        const lista = state.novaTurmaAlunos;
        state.novaTurmaAlunos = lista.includes(nome) ? lista.filter(x => x !== nome) : [...lista, nome];
        render();
        break;
      }

      case "criar-turma-professor": {
        const professorId = state.profTurmasModalId;
        const school = state.data.escolas[state.escolaSelecionadaId];
        if(!professorId || !school) break;
        const nome = (document.getElementById("nova-turma-nome")?.value || "").trim();
        const disciplina = document.getElementById("nova-turma-disciplina")?.value || "";
        const horario = (document.getElementById("nova-turma-horario")?.value || "").trim();
        const sala = (document.getElementById("nova-turma-sala")?.value || "").trim();
        state.profTurmasModalErro = "";
        state.profTurmasModalMensagem = "";
        if(!nome){
          state.profTurmasModalErro = "Digite o nome da turma.";
          render();
          break;
        }
        if(!disciplina){
          state.profTurmasModalErro = "Selecione a disciplina da turma.";
          render();
          break;
        }
        state.novaTurmaSalvando = true;
        render();
        try {
          await setDoc(doc(collection(db, "turmas")), {
            nome, horario, sala,
            escola: school.nome,
            escolaId: state.escolaSelecionadaId,
            disciplina,
            professorId,
            alunos: state.novaTurmaAlunos,
          });
          state.profTurmasModalMensagem = `Turma "${nome}" criada com sucesso.`;
          state.novaTurmaNome = "";
          state.novaTurmaDisciplina = "";
          state.novaTurmaHorario = "";
          state.novaTurmaSala = "";
          state.novaTurmaAlunos = [];
          await carregarTurmasDoProfessorGestao(professorId);
          if(state.instTurmasEscolaId === state.escolaSelecionadaId){
            carregarTurmasDaInstituicao(state.escolaSelecionadaId);
          }
        } catch(err){
          state.profTurmasModalErro = `Não foi possível criar a turma agora${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.novaTurmaSalvando = false;
          render();
        }
        break;
      }

      case "excluir-turma-professor": {
        const id = el.dataset.id;
        const professorId = state.profTurmasModalId;
        if(!id || !professorId) break;
        if(state.profTurmaExcluirConfirmId !== id){
          state.profTurmaExcluirConfirmId = id;   // 1º toque só pede confirmação
          render();
          break;
        }
        state.profTurmaExcluirConfirmId = null;
        state.profTurmaExcluindoId = id;
        state.profTurmasModalErro = "";
        render();
        try {
          await deleteDoc(doc(db, "turmas", id));
          state.profTurmasModalTurmas = (state.profTurmasModalTurmas || []).filter(t => t.id !== id);
        } catch(err){
          state.profTurmasModalErro = `Não foi possível excluir a turma agora${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.profTurmaExcluindoId = null;
          render();
        }
        break;
      }

      case "abrir-editar-professor": {
        const id = el.dataset.id;
        const professor = (state.gestaoProfessores || []).find(p => p.id === id);
        state.editProfessorModalAberto = true;
        state.editProfessorId = id;
        state.editProfessorNome = professor?.nome || el.dataset.nome || "";
        state.editProfessorSexo = professor?.sexo || "";
        state.editProfessorDisciplinas = professor ? [...professor.disciplinas] : [];
        state.editProfessorErro = "";
        render();
        break;
      }

      case "fechar-editar-professor-modal":
        state.editProfessorModalAberto = false;
        state.editProfessorId = null;
        render();
        break;

      case "toggle-disciplina-editar-professor": {
        const curso = el.dataset.curso;
        const lista = state.editProfessorDisciplinas;
        state.editProfessorDisciplinas = lista.includes(curso) ? lista.filter(x => x !== curso) : [...lista, curso];
        render();
        break;
      }

      case "salvar-edicao-professor": {
        const uid = state.editProfessorId;
        if(!uid) break;
        const nome = (document.getElementById("edit-professor-nome")?.value || "").trim();
        state.editProfessorErro = "";
        if(!nome){
          state.editProfessorErro = "Digite o nome do professor.";
          render();
          break;
        }
        if(state.editProfessorDisciplinas.length === 0){
          state.editProfessorErro = "Selecione ao menos uma disciplina.";
          render();
          break;
        }
        state.editProfessorSalvando = true;
        render();
        try {
          await salvarEdicaoProfessor(uid, nome, state.editProfessorDisciplinas, state.editProfessorSexo);
          state.editProfessorModalAberto = false;
          state.editProfessorId = null;
          await carregarEquipeDaEscola(state.escolaSelecionadaId);
        } catch(err){
          state.editProfessorErro = `Não foi possível salvar as alterações agora${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.editProfessorSalvando = false;
          render();
        }
        break;
      }

      case "confirmar-excluir-professor": {
        const id = el.dataset.id;
        const nome = el.dataset.nome || "este professor";
        if(!id) break;
        // Confirmação nativa mesmo — é uma ação destrutiva (some da unidade
        // atual e apaga as turmas dele aqui) e não tem "desfazer".
        const qtdTurmas = (state.instTurmas || []).filter(t => t.professorId === id).length;
        const aviso = qtdTurmas
          ? `${nome} ainda tem ${qtdTurmas} turma${qtdTurmas === 1 ? "" : "s"} nesta unidade. Para não perder as turmas e as chamadas, cancele e use Transferir (toque no nome do professor) antes de excluir.\n\nExcluir mesmo assim? As turmas dele nesta unidade serão excluídas. Se esta era a única unidade dele, o acesso também é encerrado.`
          : `Remover ${nome} desta unidade? Se esta era a única unidade dele, o acesso também é encerrado.`;
        const ok = window.confirm(aviso);
        if(!ok) break;
        state.editProfessorExcluindoId = id;
        render();
        try {
          await excluirProfessorDaEscola(id, state.escolaSelecionadaId);
          await carregarEquipeDaEscola(state.escolaSelecionadaId);
        } catch(err){
          state.gestaoEquipeErro = `Não foi possível excluir o professor agora${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.editProfessorExcluindoId = null;
          render();
        }
        break;
      }

      case "abrir-importar-turmas": {
        state.importTurmasModalAberto = true;
        state.importTurmasTexto = "";
        state.importTurmasArquivoNome = "";
        state.importTurmasPreview = null;
        state.importTurmasErro = "";
        state.importTurmasResultado = null;
        render();
        if((state.gestaoProfessores === null || state.gestaoEquipeEscolaId !== state.escolaSelecionadaId)
          && !state.gestaoEquipeCarregando && state.escolaSelecionadaId){
          carregarEquipeDaEscola(state.escolaSelecionadaId);
        }
        break;
      }

      case "fechar-importar-turmas-modal":
        state.importTurmasModalAberto = false;
        render();
        break;

      case "toggle-importar-linha": {
        const i = Number(el.dataset.row);
        if(!state.importTurmasPreview || !state.importTurmasPreview[i]) break;
        state.importTurmasPreview[i].selecionada = !state.importTurmasPreview[i].selecionada;
        render();
        break;
      }

      case "confirmar-importar-turmas": {
        const escola = state.data.escolas?.[state.escolaSelecionadaId];
        if(!escola || !state.importTurmasPreview) break;
        state.importTurmasSalvando = true;
        state.importTurmasErro = "";
        render();
        try {
          const resultado = await importarTurmasEmLote(
            state.importTurmasPreview, state.escolaSelecionadaId, escola.nome, state.gestaoProfessores || [],
          );
          state.importTurmasResultado = resultado;
          state.importTurmasPreview = null;
          state.importTurmasTexto = "";
          if(state.instTurmasEscolaId === state.escolaSelecionadaId){
            carregarTurmasDaInstituicao(state.escolaSelecionadaId);
          }
        } catch(err){
          state.importTurmasErro = `Não foi possível importar as turmas agora${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.importTurmasSalvando = false;
          render();
        }
        break;
      }

      case "abrir-responsavel-vinculos": {
        const id = el.dataset.id;
        const responsavel = (state.gestaoResponsaveis || []).find(r => r.id === id);
        state.respModalId = id;
        state.respModalNome = el.dataset.nome || "";
        state.respModalAlunosIds = responsavel ? [...responsavel.alunosIds] : [];
        state.respModalNomeInput = responsavel ? responsavel.nome : (el.dataset.nome || "");
        state.respModalParentesco = responsavel ? (responsavel.parentesco || "") : "";
        state.respModalContato = responsavel ? (responsavel.contato || "") : "";
        state.respModalEmail = responsavel ? (responsavel.email || "") : "";
        state.respModalDadosErro = "";
        state.respModalDadosMsg = "";
        state.respModalErro = "";
        state.respModalMensagem = "";
        state.respModalEditandoVinculos = false;
        render();
        if(!state.gestaoAlunosEscola && state.escolaSelecionadaId) carregarAlunosParaVinculo(state.escolaSelecionadaId);
        break;
      }

      case "salvar-resp-dados": {
        const id = state.respModalId;
        const responsavel = (state.gestaoResponsaveis || []).find(r => r.id === id);
        if(!id || !responsavel) break;
        const nome = (state.respModalNomeInput || "").trim().replace(/\s+/g, " ");
        const contato = (state.respModalContato || "").trim();
        const email = (state.respModalEmail || "").trim().toLowerCase();
        const parentesco = state.respModalParentesco || "";
        state.respModalDadosErro = "";
        state.respModalDadosMsg = "";
        if(!nome){ state.respModalDadosErro = "O nome não pode ficar vazio."; render(); break; }
        if(email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)){ state.respModalDadosErro = "E-mail inválido."; render(); break; }
        const mudouEmail = email !== (responsavel.email || "").toLowerCase();
        if(mudouEmail && responsavel.uid && !email){ state.respModalDadosErro = "O e-mail de quem tem login não pode ficar vazio."; render(); break; }

        state.respModalDadosSalvando = true;
        render();
        const avisos = [];
        try {
          // 1) Cadastro: nome, parentesco, contato (e e-mail, se ainda não há login)
          const dados = { nome, contato, parentesco };
          if(mudouEmail && !responsavel.uid) dados.email = email;
          await updateDoc(doc(db, "responsaveis", id), dados);
          const nomeMudou = nome !== responsavel.nome;
          responsavel.nome = nome;
          responsavel.contato = contato;
          responsavel.parentesco = parentesco;
          if(mudouEmail && !responsavel.uid) responsavel.email = email;
          state.respModalNome = nome;

          // 2) Nome também no login (usuarios/{uid})
          if(responsavel.uid && nomeMudou){
            try { await updateDoc(doc(db, "usuarios", responsavel.uid), { nome }); }
            catch(e){ console.warn("Nome no login não atualizado:", e?.code || e); avisos.push("o nome no login não foi atualizado (veja as regras do Firestore)"); }
          }

          // 3) E-mail do login: só o Admin SDK consegue trocar (Cloud Function)
          if(mudouEmail && responsavel.uid){
            try {
              await chamarFuncaoAdmin("atualizarEmailUsuario", { uid: responsavel.uid, email });
              await updateDoc(doc(db, "responsaveis", id), { email });
              responsavel.email = email;
            } catch(err){
              const code = err?.code || "";
              if(code === "functions/not-found" || code === "functions/unavailable" || code === "functions/internal"){
                avisos.push("o e-mail do login NÃO foi trocado: falta publicar a Cloud Function atualizarEmailUsuario");
              } else if(code === "functions/already-exists"){
                avisos.push("o e-mail do login NÃO foi trocado: já existe outra conta com esse e-mail");
              } else {
                avisos.push(`o e-mail do login NÃO foi trocado${code ? ` (${code})` : ""}`);
              }
              state.respModalEmail = responsavel.email || "";
            }
          }
          state.respModalDadosMsg = avisos.length ? "Dados salvos." : "Dados do responsável atualizados.";
          if(avisos.length) state.respModalDadosErro = `Atenção: ${avisos.join("; ")}.`;
        } catch(err){
          state.respModalDadosErro = `Não foi possível salvar agora${err?.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.respModalDadosSalvando = false;
          render();
        }
        break;
      }

      case "fechar-responsavel-modal":
        state.respModalId = null;
        render();
        break;

      case "toggle-resp-vinculo-aluno": {
        const id = el.dataset.id;
        const lista = state.respModalAlunosIds;
        state.respModalAlunosIds = lista.includes(id) ? lista.filter(x => x !== id) : [...lista, id];
        render();
        break;
      }

      case "editar-resp-vinculos": {
        state.respModalEditandoVinculos = true;
        state.respModalErro = "";
        state.respModalMensagem = "";
        render();
        break;
      }

      case "cancelar-resp-vinculos": {
        const responsavel = (state.gestaoResponsaveis || []).find(r => r.id === state.respModalId);
        state.respModalAlunosIds = responsavel ? [...responsavel.alunosIds] : [];
        state.respModalEditandoVinculos = false;
        render();
        break;
      }

      case "salvar-resp-vinculos": {
        const id = state.respModalId;
        const responsavel = (state.gestaoResponsaveis || []).find(r => r.id === id);
        if(!id || !responsavel) break;
        state.respModalErro = "";
        state.respModalMensagem = "";
        state.respModalSalvando = true;
        render();
        try {
          await updateDoc(doc(db, "responsaveis", id), { alunosIds: state.respModalAlunosIds });
          // Se este responsável já tem login, mantém o dashboard dele em dia.
          if(responsavel.uid){
            await updateDoc(doc(db, "usuarios", responsavel.uid), { alunosIds: state.respModalAlunosIds });
          }
          responsavel.alunosIds = [...state.respModalAlunosIds];
          state.respModalMensagem = "Vínculos atualizados.";
          state.respModalEditandoVinculos = false;
        } catch(err){
          state.respModalErro = `Não foi possível salvar os vínculos agora${err.code ? ` (${err.code})` : ""}.`;
        } finally {
          state.respModalSalvando = false;
          render();
        }
        break;
      }

      /* ---------- Calendário ---------- */
      case "cal-mes-anterior": {
        const c = state.cal;
        c.mes -= 1;
        if(c.mes < 0){ c.mes = 11; c.ano -= 1; }
        render();
        break;
      }
      case "cal-mes-proximo": {
        const c = state.cal;
        c.mes += 1;
        if(c.mes > 11){ c.mes = 0; c.ano += 1; }
        render();
        break;
      }
      case "cal-hoje": {
        const hoje = new Date();
        state.cal.ano = hoje.getFullYear();
        state.cal.mes = hoje.getMonth();
        render();
        break;
      }
      case "cal-abrir-dia":
        state.cal.diaAberto = el.dataset.dia;
        state.cal.excluirConfirmId = null;
        render();
        break;
      case "cal-fechar-dia":
        state.cal.diaAberto = null;
        state.cal.excluirConfirmId = null;
        render();
        break;
      case "cal-atualizar":
        if(state.screen === "professor") carregarEventosDoProfessor(true);
        else if(state.screen === "instituicao") carregarEventosDaInstituicao(state.escolaSelecionadaId, true);
        else carregarCalendarioDoAluno(calAlunoAtual(), true);
        break;

      case "cal-novo-evento": {
        const turmas = state.data.professorTurmas;
        const turmaPadrao = turmas.find(t => t.id === state.professorTurmaId) || turmas[0];
        state.cal.form = {
          tipo: "aviso", titulo: "", descricao: "",
          data: el.dataset.dia || hojeISO(),
          alvo: "turma", turmaId: turmaPadrao ? turmaPadrao.id : "", alunoNome: "",
          paraQuem: "todos", salvando: false, erro: "",
        };
        state.cal.diaAberto = null;
        render();
        break;
      }
      case "cal-fechar-form":
        state.cal.form = null;
        render();
        break;

      case "cal-salvar-evento": {
        const cal = state.cal;
        const f = cal.form;
        if(!f || f.salvando) break;
        const turma = state.data.professorTurmas.find(t => t.id === f.turmaId);
        const titulo = (f.titulo || "").trim();
        const alunosDaTurma = turma ? (turma.alunos || []) : [];

        let erro = "";
        let destinatarios = [];
        if(!titulo) erro = "Digite o título do aviso.";
        else if(!dataValida(f.data)) erro = "Escolha uma data válida.";
        else if(!turma) erro = "Escolha a turma.";
        else if(f.alvo === "aluno"){
          if(!f.alunoNome || !alunosDaTurma.includes(f.alunoNome)) erro = "Escolha o aluno.";
          else destinatarios = [chaveAluno(turma.escolaId, f.alunoNome)];
        } else {
          if(alunosDaTurma.length === 0) erro = "Esta turma ainda não tem alunos.";
          else destinatarios = [...new Set(alunosDaTurma.map(n => chaveAluno(turma.escolaId, n)))];
        }
        if(erro){ f.erro = erro; render(); break; }

        f.erro = "";
        f.salvando = true;
        render();
        try {
          const dados = {
            tipo: f.tipo === "lembrete" ? "lembrete" : "aviso",
            titulo,
            descricao: (f.descricao || "").trim(),
            data: f.data,
            alvo: f.alvo === "aluno" ? "aluno" : "turma",
            paraQuem: ["todos", "responsaveis", "alunos"].includes(f.paraQuem) ? f.paraQuem : "todos",
            turmaId: turma.id,
            turmaNome: turma.nome || "",
            disciplina: turma.disciplina || "",
            alunoNome: f.alvo === "aluno" ? f.alunoNome : "",
            escolaId: turma.escolaId,
            destinatarios,
            professorId: state.authUser.uid,
            professorNome: state.data.professorNome || "",
            criadoEm: new Date().toISOString(),
          };
          const ref = doc(collection(db, "eventosCalendario"));
          await setDoc(ref, dados);
          cal.prof.eventos.push({ id: ref.id, ...dados });
          // leva o calendário pro mês do aviso e abre o dia, pra a pessoa ver onde ele caiu
          const [ano, mes] = dados.data.split("-").map(Number);
          cal.ano = ano;
          cal.mes = mes - 1;
          cal.diaAberto = dados.data;
          cal.form = null;
        } catch(err){
          f.erro = `Não foi possível salvar o aviso agora${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
          f.salvando = false;
          console.error("Erro ao salvar aviso:", err?.code, err);
        } finally {
          render();
        }
        break;
      }

      case "cal-cancelar-exclusao":
        state.cal.excluirConfirmId = null;
        render();
        break;

      case "cal-excluir-evento": {
        const cal = state.cal;
        const id = el.dataset.id;
        if(cal.excluirConfirmId !== id){   // 1º toque só pede confirmação
          cal.excluirConfirmId = id;
          render();
          break;
        }
        cal.excluindoId = id;
        render();
        try {
          await deleteDoc(doc(db, "eventosCalendario", id));
          cal.prof.eventos = cal.prof.eventos.filter(e => e.id !== id);
        } catch(err){
          cal.prof.erro = `Não foi possível excluir o aviso agora${err?.code ? ` (${err.code})` : ""}.`;
          cal.diaAberto = null;
        } finally {
          cal.excluirConfirmId = null;
          cal.excluindoId = null;
          render();
        }
        break;
      }

      /* ---------------- Calendário da secretaria ---------------- */
      case "calinst-novo-evento": {
        state.cal.formInst = {
          tipo: "sem_aula", titulo: "", descricao: "",
          data: el.dataset.dia || hojeISO(),
          cursosTodos: true, cursosSelecionados: [],
          salvando: false, erro: "",
        };
        state.cal.diaAberto = null;
        render();
        break;
      }
      case "calinst-fechar-form":
        state.cal.formInst = null;
        render();
        break;

      case "calinst-toggle-todos-cursos": {
        const f = state.cal.formInst;
        if(!f) break;
        f.cursosTodos = !f.cursosTodos;
        // ao desmarcar "todos", parte de tudo marcado — a pessoa desmarca
        // só as exceções (ex.: tirar a Recreação de um feriado).
        if(!f.cursosTodos) f.cursosSelecionados = cursosDaEscola(state.data.escolas[state.escolaSelecionadaId]?.nome || "").slice();
        render();
        break;
      }
      case "calinst-toggle-curso": {
        const f = state.cal.formInst;
        const curso = el.dataset.curso;
        if(!f || !curso) break;
        f.cursosSelecionados = f.cursosSelecionados.includes(curso)
          ? f.cursosSelecionados.filter(c => c !== curso)
          : [...f.cursosSelecionados, curso];
        render();
        break;
      }

      case "calinst-salvar-evento": {
        const cal = state.cal;
        const f = cal.formInst;
        if(!f || f.salvando) break;
        const titulo = (f.titulo || "").trim();
        const escolaId = state.escolaSelecionadaId;

        const cursos = f.cursosTodos ? null : f.cursosSelecionados;

        let erro = "";
        if(!titulo) erro = "Digite o título.";
        else if(!dataValida(f.data)) erro = "Escolha uma data válida.";
        else if(!escolaId) erro = "Selecione a unidade primeiro.";
        else if(cursos && cursos.length === 0) erro = "Selecione ao menos um curso, ou marque \"Todos os cursos\".";
        if(erro){ f.erro = erro; render(); break; }

        f.erro = "";
        f.salvando = true;
        render();
        try {
          const dados = {
            escopo: "escola",
            tipo: Object.keys(TIPOS_INSTITUICAO).includes(f.tipo) ? f.tipo : "aviso",
            titulo,
            descricao: (f.descricao || "").trim(),
            data: f.data,
            escolaId,
            cursos,
            destinatarios: destinatariosDaEscola(escolaId, cursos),
            destinatariosProfessores: destinatariosProfessoresDaEscola(cursos),
            criadoPorId: state.authUser.uid,
            criadoPorNome: (state.perfil?.nome || "").trim() || "Secretaria",
            criadoEm: new Date().toISOString(),
          };
          const ref = doc(collection(db, "eventosCalendario"));
          await setDoc(ref, dados);
          const cache = cal.inst.cache[escolaId] || (cal.inst.cache[escolaId] = { eventos: [], carregando: false, erro: "", carregadoEm: Date.now() });
          cache.eventos.push({ id: ref.id, ...dados });
          // leva o calendário pro mês do item e abre o dia, pra a secretaria ver onde caiu
          const [ano, mes] = dados.data.split("-").map(Number);
          cal.ano = ano;
          cal.mes = mes - 1;
          cal.diaAberto = dados.data;
          cal.formInst = null;
        } catch(err){
          f.erro = `Não foi possível salvar agora${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
          f.salvando = false;
          console.error("Erro ao salvar item do calendário da secretaria:", err?.code, err);
        } finally {
          render();
        }
        break;
      }

      case "calinst-excluir-evento": {
        const cal = state.cal;
        const id = el.dataset.id;
        const escolaId = state.escolaSelecionadaId;
        const cache = cal.inst.cache[escolaId];
        if(cal.excluirConfirmId !== id){   // 1º toque só pede confirmação
          cal.excluirConfirmId = id;
          render();
          break;
        }
        cal.excluindoId = id;
        render();
        try {
          await deleteDoc(doc(db, "eventosCalendario", id));
          if(cache) cache.eventos = cache.eventos.filter(e => e.id !== id);
        } catch(err){
          if(cache) cache.erro = `Não foi possível excluir agora${err?.code ? ` (${err.code})` : ""}.`;
          cal.diaAberto = null;
        } finally {
          cal.excluirConfirmId = null;
          cal.excluindoId = null;
          render();
        }
        break;
      }

      /* ---------------- Importar calendário da SEED ---------------- */
      case "calseed-abrir":
        state.cal.seed = {
          itens: CALENDARIO_SEED_PR_2026
            .slice()
            .sort((a, b) => a.data.localeCompare(b.data))
            .map(it => ({ ...it, incluir: true })),
          cursosTodos: true, cursosSelecionados: [],
          enviando: false,
          erro: "",
        };
        render();
        break;
      case "calseed-fechar":
        state.cal.seed = null;
        render();
        break;
      case "calseed-marcar-todos":
        if(state.cal.seed) state.cal.seed.itens.forEach(i => { i.incluir = true; });
        render();
        break;
      case "calseed-desmarcar-todos":
        if(state.cal.seed) state.cal.seed.itens.forEach(i => { i.incluir = false; });
        render();
        break;
      case "calseed-toggle": {
        const idx = Number(el.dataset.idx);
        const item = state.cal.seed && state.cal.seed.itens[idx];
        if(item) item.incluir = !item.incluir;
        render();
        break;
      }
      case "calseed-toggle-todos-cursos": {
        const seed = state.cal.seed;
        if(!seed) break;
        seed.cursosTodos = !seed.cursosTodos;
        if(!seed.cursosTodos) seed.cursosSelecionados = cursosDaEscola(state.data.escolas[state.escolaSelecionadaId]?.nome || "").slice();
        render();
        break;
      }
      case "calseed-toggle-curso": {
        const seed = state.cal.seed;
        const curso = el.dataset.curso;
        if(!seed || !curso) break;
        seed.cursosSelecionados = seed.cursosSelecionados.includes(curso)
          ? seed.cursosSelecionados.filter(c => c !== curso)
          : [...seed.cursosSelecionados, curso];
        render();
        break;
      }
      case "calseed-confirmar": {
        const seed = state.cal.seed;
        if(!seed || seed.enviando) break;
        const selecionados = seed.itens.filter(i => i.incluir);
        const escolaId = state.escolaSelecionadaId;
        if(!escolaId){ seed.erro = "Selecione a unidade primeiro."; render(); break; }
        if(selecionados.length === 0){ seed.erro = "Selecione ao menos um item pra importar."; render(); break; }

        const cursos = seed.cursosTodos ? null : seed.cursosSelecionados;
        if(cursos && cursos.length === 0){ seed.erro = "Selecione ao menos um curso, ou marque \"Todos os cursos\"."; render(); break; }

        seed.erro = "";
        seed.enviando = true;
        render();
        try {
          // Mesmo público (cursos) pra todos os itens deste lote — dá pra
          // ajustar item a item depois, criando de novo pela tela se precisar.
          const destinatarios = destinatariosDaEscola(escolaId, cursos);
          const destinatariosProfessores = destinatariosProfessoresDaEscola(cursos);
          const criadoEm = new Date().toISOString();
          const criadoPorNome = (state.perfil?.nome || "").trim() || "Secretaria";

          const batch = writeBatch(db);
          const novos = [];
          selecionados.forEach(item => {
            const ref = doc(collection(db, "eventosCalendario"));
            const dados = {
              escopo: "escola",
              tipo: Object.keys(TIPOS_INSTITUICAO).includes(item.tipo) ? item.tipo : "aviso",
              titulo: item.titulo,
              descricao: item.descricao || "",
              data: item.data,
              escolaId,
              cursos,
              destinatarios,
              destinatariosProfessores,
              criadoPorId: state.authUser.uid,
              criadoPorNome,
              criadoEm,
              origemSeed: true,
            };
            batch.set(ref, dados);
            novos.push({ id: ref.id, ...dados });
          });
          await batch.commit();

          const cache = state.cal.inst.cache[escolaId] || (state.cal.inst.cache[escolaId] = { eventos: [], carregando: false, erro: "", carregadoEm: Date.now() });
          cache.eventos.push(...novos);
          state.cal.seed = null;
        } catch(err){
          seed.erro = `Não foi possível importar agora${err?.code ? ` (${err.code})` : ""}. Tente de novo.`;
          seed.enviando = false;
          console.error("Erro ao importar calendário da SEED:", err?.code, err);
        } finally {
          render();
        }
        break;
      }

      case "noop":
        break;
    }
  });
}

bindEvents();
render();
