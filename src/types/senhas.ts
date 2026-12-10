export type SistemaSenha = 'vanguard' | 'bencot' | 'benhub';

export const SISTEMAS_SENHA: { id: SistemaSenha; nome: string }[] = [
  { id: 'vanguard', nome: 'Vanguard' },
  { id: 'bencot', nome: 'BenCot' },
  { id: 'benhub', nome: 'BenHub' },
];

export interface EquipeSenha {
  codigo: string;
  nome: string;
}

export interface SistemaDaFicha {
  senha: string | null;
  status: 'pendente' | 'alterada';
  geradaEm: string;
  alteradaEm: string | null;
  alteradaPor: string | null;
}

export interface FichaSenha {
  id: string;
  nome: string;
  login: string;
  equipeCodigo: string;
  criadoEm: string;
  sistemas: Record<SistemaSenha, SistemaDaFicha>;
}

export interface ProgressoEquipe {
  codigo: string;
  nome: string;
  total: number;
  concluidos: number;
}
