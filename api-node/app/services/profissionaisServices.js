/**
 * Regras de negócio de profissionais.
 *
 * Cada handler é um controller Express que lê/escreve no arquivo de dados
 * via lib/dados.js. Regras principais:
 * - Nome é único (cadastro e atualização rejeitam duplicados).
 * - Excluir um profissional remove em cascata todas as sessões vinculadas
 *   a ele e, consequentemente, os participantes dessas sessões.
 */
import { lerDados, salvarDados, proximoId } from '../lib/dados.js';

/* ------------------------------- Leitura -------------------------------- */

/**
 * GET /profissionais/buscar (1º handler).
 * Sem query params devolve a lista completa; com query params guarda a
 * lista em `res.locals` e chama `next()` para o filtro responder.
 */
export async function listarProfissionais(req, res, next) {
    try {
        const dados = await lerDados();
        const profissionais = dados.profissionais;
        const temFiltros = Object.keys(req.query).length > 0;

        if (!temFiltros) {
            return res.status(200).json(profissionais);
        }

        res.locals.profissionaisCompartilhados = profissionais;
        return next();
    } catch (error) {
        console.error('Erro ao listar profissionais:', error.message);
        return res.status(500).send('Erro ao listar profissionais');
    }
}

/**
 * GET /profissionais/buscar (2º handler, quando há filtros).
 * Filtra por `nome` e `profissao` (parcial, sem diferenciar maiúsculas).
 */
export function filtrarProfissionais(req, res) {
    try {
        const profissionais = res.locals.profissionaisCompartilhados || [];
        const { nome, profissao } = req.query;

        const filtrados = profissionais.filter((profissional) => {
            if (
                nome &&
                !String(profissional.nome ?? '')
                    .toLowerCase()
                    .includes(String(nome).toLowerCase())
            ) {
                return false;
            }

            if (
                profissao &&
                !String(profissional.profissao ?? '')
                    .toLowerCase()
                    .includes(String(profissao).toLowerCase())
            ) {
                return false;
            }

            return true;
        });

        if (filtrados.length === 0) {
            return res.status(404).send('Nenhum registro encontrado');
        }

        return res.status(200).json(filtrados);
    } catch (error) {
        console.error('Erro ao filtrar profissionais:', error.message);
        return res.status(500).send('Erro ao realizar a busca');
    }
}

function normalizarHorario(valor) {
    const texto = String(valor ?? '').trim();
    if (!texto) return '';
    const match = texto.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
    return match ? `${match[1]}:${match[2]}` : null;
}

function validarHorarioTrabalho(inicio, fim) {
    if (!inicio && !fim) return { inicio: '', fim: '' };
    if (!inicio || !fim) {
        return { erro: 'Informe o horário inicial e final de atendimento do profissional.' };
    }
    const inicioNormalizado = normalizarHorario(inicio);
    const fimNormalizado = normalizarHorario(fim);
    if (!inicioNormalizado || !fimNormalizado) {
        return { erro: 'Horário de atendimento inválido. Use o formato HH:MM.' };
    }
    if (inicioNormalizado >= fimNormalizado) {
        return { erro: 'O horário inicial deve ser menor que o horário final de atendimento.' };
    }
    return { inicio: inicioNormalizado, fim: fimNormalizado };
}

/* ------------------------------ Cadastro -------------------------------- */

/**
 * POST /profissionais
 * Body: { nome, profissao, horario_inicio?, horario_fim? }. Rejeita campos vazios (400) e nome duplicado
 * (409). Devolve 201 com o registro criado.
 */
export async function cadastrarProfissionais(req, res) {
    try {
        const dados = await lerDados();
        const nome = String(req.body?.nome ?? '').trim();
        const profissao = String(req.body?.profissao ?? '').trim();
        const horario = validarHorarioTrabalho(req.body?.horario_inicio, req.body?.horario_fim);

        if (!nome || !profissao) {
            return res.status(400).send('Os campos nome e profissao são obrigatórios.');
        }
        if (horario.erro) {
            return res.status(400).send(horario.erro);
        }

        const profissionalExiste = dados.profissionais.some(
            (profissional) =>
                String(profissional.nome ?? '').trim().toLowerCase() === nome.toLowerCase(),
        );

        if (profissionalExiste) {
            return res.status(409).send('O profissional já está cadastrado no sistema.');
        }

        const novoProfissional = {
            id: proximoId(dados.profissionais),
            nome,
            profissao,
            horario_inicio: horario.inicio,
            horario_fim: horario.fim,
        };

        dados.profissionais.push(novoProfissional);
        await salvarDados(dados);

        return res.status(201).json({
            mensagem: 'Profissional cadastrado com sucesso!',
            dados: novoProfissional,
        });
    } catch (error) {
        console.error('Erro ao cadastrar profissional:', error.message);
        return res.status(500).send('Erro ao cadastrar profissional');
    }
}

/* ----------------------------- Atualização ------------------------------ */

/**
 * PUT /profissionais/atualizar/:id
 * Body: { nome?, profissao?, horario_inicio?, horario_fim? }. Campos ausentes mantêm os valores atuais;
 * rejeita 404 (id inexistente), 400 (campos vazios) e 409 (nome em uso).
 */
export async function atualizarProfissionais(req, res) {
    try {
        const dados = await lerDados();
        const id = Number(req.params.id);
        const index = dados.profissionais.findIndex(
            (profissional) => Number(profissional.id) === id,
        );

        if (index === -1) {
            return res.status(404).send('Profissional não encontrado');
        }

        const atual = dados.profissionais[index];
        const nomeFinal =
            req.body?.nome !== undefined ? String(req.body.nome).trim() : atual.nome;
        const profissaoFinal =
            req.body?.profissao !== undefined
                ? String(req.body.profissao).trim()
                : atual.profissao;
        const horarioInformado =
            req.body?.horario_inicio !== undefined || req.body?.horario_fim !== undefined;
        const horario = horarioInformado
            ? validarHorarioTrabalho(req.body?.horario_inicio, req.body?.horario_fim)
            : { inicio: atual.horario_inicio ?? '', fim: atual.horario_fim ?? '' };

        if (!nomeFinal || !profissaoFinal) {
            return res.status(400).send('Os campos nome e profissao são obrigatórios.');
        }
        if (horario.erro) {
            return res.status(400).send(horario.erro);
        }

        const nomeEmUso = dados.profissionais.some(
            (profissional) =>
                Number(profissional.id) !== id &&
                String(profissional.nome ?? '').trim().toLowerCase() ===
                    nomeFinal.toLowerCase(),
        );

        if (nomeEmUso) {
            return res.status(409).send('Já existe um profissional com esse nome.');
        }

        dados.profissionais[index] = {
            ...atual,
            nome: nomeFinal,
            profissao: profissaoFinal,
            horario_inicio: horario.inicio,
            horario_fim: horario.fim,
        };

        await salvarDados(dados);

        return res.status(200).json({
            message: 'Profissional atualizado com sucesso',
            dados: dados.profissionais[index],
        });
    } catch (error) {
        console.error('Erro ao atualizar profissional:', error.message);
        return res.status(500).send('Erro ao atualizar o profissional');
    }
}

/* ------------------------------ Exclusão -------------------------------- */

/**
 * DELETE /profissionais/deletar/:id
 * Remove o profissional e, em cascata, todas as sessões vinculadas a ele
 * e as inscrições de participantes dessas sessões (evita dados órfãos).
 */
export async function deleteProfissionais(req, res) {
    try {
        const dados = await lerDados();
        const id = Number(req.params.id);
        const index = dados.profissionais.findIndex(
            (profissional) => Number(profissional.id) === id,
        );

        if (index === -1) {
            return res.status(404).send('Profissional não encontrado');
        }

        // Sessões do profissional e seus ids (para remover os participantes).
        const sessoesVinculadas = dados.sessoes.filter(
            (sessao) => Number(sessao.profissional_id) === id,
        );
        const idsSessoesVinculadas = new Set(
            sessoesVinculadas.map((sessao) => Number(sessao.id)),
        );

        dados.sessoes = dados.sessoes.filter(
            (sessao) => Number(sessao.profissional_id) !== id,
        );

        dados.participantes_sessoes = dados.participantes_sessoes.filter(
            (participante) => !idsSessoesVinculadas.has(Number(participante.sessao_id)),
        );

        dados.profissionais.splice(index, 1);
        await salvarDados(dados);

        return res.status(200).json({
            message: 'Profissional excluído com sucesso!',
            sessoes_removidas: sessoesVinculadas.length,
        });
    } catch (error) {
        console.error('Erro ao excluir profissional:', error.message);
        return res.status(500).send('Erro ao excluir o profissional');
    }
}
