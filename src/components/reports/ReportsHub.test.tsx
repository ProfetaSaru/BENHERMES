import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReportsHub } from './ReportsHub';
import { ConfirmDialogProvider } from '../common/ConfirmDialogProvider';
import { BUILTIN_TEMPLATES } from '../../templates/reports';
import { MarkdownTemplateMeta, ParsedMarkdownTemplate } from '../../types/markdownTemplate';
import { useMarkdownTemplates } from '../../hooks/useMarkdownTemplates';
import { Task } from '../../types/task';

function buildTemplateControls(
  template: MarkdownTemplateMeta
): ReturnType<typeof useMarkdownTemplates> {
  const parsed: ParsedMarkdownTemplate = {
    meta: template,
    fields: template.fields || [],
    templateBody: template.templateBody || template.rawContent || '',
  };

  return {
    templates: BUILTIN_TEMPLATES,
    builtinTemplates: BUILTIN_TEMPLATES,
    activeTemplateId: template.id,
    activeTemplate: template,
    parsedActiveTemplate: parsed,
    fieldValues: {},
    fieldsByTemplate: {},
    setFieldValue: vi.fn(),
    resetFieldValues: vi.fn(),
    selectTemplate: vi.fn(),
    restoreTemplateState: vi.fn(),
    hydrateDrafts: vi.fn(),
    resetAllDrafts: vi.fn(),
  };
}

function renderReportsHub(options: {
  templateId: string;
  tasks?: Task[];
  autoSaveStatus?: 'idle' | 'saving' | 'saved' | 'error';
  lastAutoSavedTime?: string | null;
}) {
  const template = BUILTIN_TEMPLATES.find((t) => t.id === options.templateId);
  if (!template) {
    throw new Error(`Template não encontrado: ${options.templateId}`);
  }

  return renderToStaticMarkup(
    <ConfirmDialogProvider>
      <ReportsHub
        tasks={options.tasks ?? []}
        formData={{ category: '', title: '', description: '', start: '', end: '' }}
        isEditing={false}
        onFieldChange={vi.fn()}
        onSubmitTask={vi.fn()}
        onCancelEditTask={vi.fn()}
        onEditTask={vi.fn()}
        onDeleteTask={vi.fn()}
        onRequestClearAll={vi.fn()}
        onSaveReportQuick={vi.fn()}
        onSaveReportCustom={vi.fn()}
        notification={{ message: '', type: '' }}
        onNotify={vi.fn()}
        templateControls={buildTemplateControls(template)}
        autoSaveStatus={options.autoSaveStatus ?? 'idle'}
        lastAutoSavedTime={options.lastAutoSavedTime ?? null}
        onRetryAutoSave={vi.fn()}
        onStartNewReport={vi.fn()}
      />
    </ConfirmDialogProvider>
  );
}

describe('ReportsHub - cabeçalho unificado de relatórios', () => {
  it('renderiza o cabeçalho em card com badges de Relatório Expansível e contagem de tarefas', () => {
    const html = renderReportsHub({
      templateId: 'atividades-padrao',
      tasks: [
        { id: '1', title: 'Tarefa 1', description: 'Desc 1', category: 'Geral', start: '08:00', end: '09:00' },
        { id: '2', title: 'Tarefa 2', description: 'Desc 2', category: 'Geral', start: '09:00', end: '10:00' },
      ],
      autoSaveStatus: 'saved',
      lastAutoSavedTime: '11:45',
    });

    expect(html).toContain('report-active-header-banner');
    expect(html).toContain('Relatório de Atividades Padrão');
    expect(html).toContain('Relatório Expansível');
    expect(html).toContain('2 tarefas');
    expect(html).toContain('Salvo automaticamente às 11:45');
    expect(html).toContain('Novo Relatório');
    expect(html).toContain('Mudar Relatório');
    expect(html).not.toContain('runner-header-card');
  });

  it.each([
    ['novo-colaborador', 'Novo Colaborador (TI / Acessos)', 'Operacional', 'cat-operacional'],
    ['comunicado-geral', 'Comunicado Geral &amp; Aviso Interno', 'Comunicados', 'cat-comunicados'],
    ['relatorio-incidente', 'Relatório de Incidente / Pós-Mortem', 'Incidentes', 'cat-incidentes'],
  ])(
    'renderiza o mesmo cabeçalho unificado para o formulário direto %s com badge de tipo, categoria e auto-save',
    (templateId, expectedTitle, expectedCategoryLabel, expectedCategoryClass) => {
      const html = renderReportsHub({
        templateId,
        autoSaveStatus: 'saved',
        lastAutoSavedTime: '11:50',
      });

      expect(html).toContain('report-active-header-banner');
      expect(html).toContain(expectedTitle);
      expect(html).toContain('active-header-badge direct');
      expect(html).toContain('Formulário Direto');
      expect(html).toContain(`active-header-badge category ${expectedCategoryClass}`);
      expect(html).toContain(expectedCategoryLabel);
      expect(html).toContain('Salvo automaticamente às 11:50');
      expect(html).toContain('Novo Relatório');
      expect(html).toContain('Mudar Relatório');
      expect(html).not.toContain('runner-header-card');
    }
  );

  it('exibe alerta de falha no salvamento automático com botão de tentar novamente em formulários diretos', () => {
    const html = renderReportsHub({
      templateId: 'comunicado-geral',
      autoSaveStatus: 'error',
    });

    expect(html).toContain('role="alert"');
    expect(html).toContain('Falha ao salvar automaticamente');
    expect(html).toContain('Tentar novamente');
  });
});
