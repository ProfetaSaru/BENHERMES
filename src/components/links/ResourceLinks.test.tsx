import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AuthUser } from '../../types/auth';
import { canManageTaskResourceLinks } from '../../types/assignedTask';
import {
  canRoleLinkResourceType,
  getResourceFilePreviewInfo,
  validateCreateResourceLinkInput,
  type PendingResourceLinkDraft,
  type ResourceLinkSummary,
} from '../../types/resourceLinks';
import { ResourceLinksSection } from './ResourceLinksSection';
import { ResourceLinkPickerModal } from './ResourceLinkPickerModal';
import { ResourceLinkPreviewModal } from './ResourceLinkPreviewModal';

const supervisorUser: AuthUser = {
  id: 'sup-1',
  username: 'supervisor1',
  displayName: 'Supervisor Um',
  role: 'supervisor',
  supervisorId: null,
  supervisorName: null,
  active: true,
  createdAt: '2026-12-01T10:00:00.000Z',
};

const adminUser: AuthUser = {
  id: 'adm-1',
  username: 'admin1',
  displayName: 'Admin Um',
  role: 'admin',
  supervisorId: null,
  supervisorName: null,
  active: true,
  createdAt: '2026-12-01T10:00:00.000Z',
};

const operatorUser: AuthUser = {
  id: 'op-1',
  username: 'operador1',
  displayName: 'Operador Um',
  role: 'operador',
  supervisorId: 'sup-1',
  supervisorName: 'Supervisor Um',
  active: true,
  createdAt: '2026-12-01T10:00:00.000Z',
};

const sampleLinks: ResourceLinkSummary[] = [
  {
    id: 'link-note-1',
    entityType: 'demand',
    entityId: 'dem-1',
    resourceType: 'note',
    resourceId: 'note-1',
    title: 'Checklist de Turno',
    createdByUserId: 'sup-1',
    createdByName: 'Supervisor Um',
    createdAt: '2026-12-01T12:00:00.000Z',
    canRemove: true,
    canOpenInOriginTab: true,
  },
  {
    id: 'link-file-1',
    entityType: 'demand',
    entityId: 'dem-1',
    resourceType: 'file',
    resourceId: 'file-1',
    title: 'Manual_Operacao.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 20480,
    previewable: true,
    previewType: 'pdf',
    createdByUserId: 'sup-1',
    createdByName: 'Supervisor Um',
    createdAt: '2026-12-01T12:05:00.000Z',
    canRemove: false,
    canOpenInOriginTab: false,
  },
  {
    id: 'link-folder-1',
    entityType: 'demand',
    entityId: 'dem-1',
    resourceType: 'folder',
    resourceId: 'folder-1',
    title: 'POPs_Atendimento',
    folderId: 'folder-1',
    createdByUserId: 'sup-1',
    createdByName: 'Supervisor Um',
    createdAt: '2026-12-01T12:10:00.000Z',
    canRemove: false,
    canOpenInOriginTab: true,
  },
];

describe('ResourceLinksSection', () => {
  it('renderiza chips tipados e respeita canAdd e canRemove por vínculo', () => {
    const html = renderToStaticMarkup(
      <ResourceLinksSection
        entityType="demand"
        entityId="dem-1"
        links={sampleLinks}
        canAdd={true}
        currentUser={supervisorUser}
      />
    );

    expect(html).toContain('Checklist de Turno');
    expect(html).toContain('Manual_Operacao.pdf');
    expect(html).toContain('POPs_Atendimento');
    expect(html).toContain('Anotação');
    expect(html).toContain('Arquivo');
    expect(html).toContain('Pasta');
    expect(html).toContain('Vincular');
    expect(html).toContain('Desvincular Checklist de Turno');
    expect(html).not.toContain('Desvincular Manual_Operacao.pdf');
    expect(html).not.toContain('Desvincular POPs_Atendimento');
  });

  it('oculta botão + Vincular quando canAdd é false', () => {
    const html = renderToStaticMarkup(
      <ResourceLinksSection
        entityType="task"
        entityId="task-1"
        links={sampleLinks}
        canAdd={false}
        currentUser={operatorUser}
      />
    );

    expect(html).toContain('Checklist de Turno');
    expect(html).not.toContain('Vincular</button>');
  });

  it('renderiza modo rascunho (!entityId) com remoção de rascunho', () => {
    const drafts: PendingResourceLinkDraft[] = [
      {
        resourceType: 'note',
        resourceId: 'note-99',
        title: 'Rascunho de Nota',
      },
      {
        resourceType: 'folder',
        resourceId: 'folder-99',
        title: 'Pasta Rascunho',
        folderId: 'folder-99',
      },
    ];

    const html = renderToStaticMarkup(
      <ResourceLinksSection
        entityType="demand"
        entityId={null}
        draftLinks={drafts}
        canAdd={true}
        currentUser={supervisorUser}
        onAddDraft={() => {}}
        onRemoveDraft={() => {}}
      />
    );

    expect(html).toContain('Rascunho de Nota');
    expect(html).toContain('Pasta Rascunho');
    expect(html).toContain('Remover Rascunho de Nota');
    expect(html).toContain('Remover Pasta Rascunho');
    expect(html).toContain('Vincular');
  });

  it('modo compact não renderiza nada quando vazio e canAdd=false', () => {
    const html = renderToStaticMarkup(
      <ResourceLinksSection
        entityType="demand"
        entityId="dem-empty"
        links={[]}
        canAdd={false}
        compact={true}
        currentUser={supervisorUser}
      />
    );

    expect(html).toBe('');
  });
});

describe('ResourceLinkPickerModal', () => {
  it('oculta a aba Arquivos & Pastas para operador', () => {
    const html = renderToStaticMarkup(
      <ResourceLinkPickerModal
        isOpen={true}
        currentUser={operatorUser}
        existingKeys={new Set()}
        onSelect={() => {}}
        onClose={() => {}}
      />
    );

    expect(html).toContain('Anotações');
    expect(html).not.toContain('Arquivos &amp; Pastas');
    expect(html).not.toContain('Arquivos & Pastas');
  });

  it('exibe as abas Anotações e Arquivos & Pastas para supervisor e admin', () => {
    const supHtml = renderToStaticMarkup(
      <ResourceLinkPickerModal
        isOpen={true}
        currentUser={supervisorUser}
        existingKeys={new Set()}
        onSelect={() => {}}
        onClose={() => {}}
      />
    );
    expect(supHtml).toContain('Anotações');
    expect(supHtml).toContain('Arquivos &amp; Pastas');

    const admHtml = renderToStaticMarkup(
      <ResourceLinkPickerModal
        isOpen={true}
        currentUser={adminUser}
        existingKeys={new Set()}
        onSelect={() => {}}
        onClose={() => {}}
      />
    );
    expect(admHtml).toContain('Anotações');
    expect(admHtml).toContain('Arquivos &amp; Pastas');
  });
});

describe('ResourceLinkPreviewModal', () => {
  it('oculta botão "Abrir na aba" quando canOpenInOriginTab é false', () => {
    const html = renderToStaticMarkup(
      <ResourceLinkPreviewModal
        isOpen={true}
        link={sampleLinks[1]}
        onClose={() => {}}
        onOpenOrigin={() => {}}
      />
    );

    expect(html).toContain('Manual_Operacao.pdf');
    expect(html).not.toContain('Abrir na aba');
  });

  it('exibe botão "Abrir na aba" quando canOpenInOriginTab é true e onOpenOrigin é fornecido', () => {
    const html = renderToStaticMarkup(
      <ResourceLinkPreviewModal
        isOpen={true}
        link={sampleLinks[0]}
        onClose={() => {}}
        onOpenOrigin={() => {}}
      />
    );

    expect(html).toContain('Checklist de Turno');
    expect(html).toContain('Abrir na aba');
  });
});

describe('Helpers puros de Resource Links', () => {
  it('validateCreateResourceLinkInput valida e sanitiza corretamente', () => {
    const ok = validateCreateResourceLinkInput({
      entityType: 'demand',
      entityId: ' dem-123 ',
      resourceType: 'note',
      resourceId: ' note-456 ',
    });
    expect(ok).toEqual({
      valid: true,
      sanitized: {
        entityType: 'demand',
        entityId: 'dem-123',
        resourceType: 'note',
        resourceId: 'note-456',
      },
    });

    expect(validateCreateResourceLinkInput(null).valid).toBe(false);
    expect(
      validateCreateResourceLinkInput({
        entityType: 'invalid',
        entityId: '1',
        resourceType: 'note',
        resourceId: '2',
      }).valid
    ).toBe(false);
    expect(
      validateCreateResourceLinkInput({
        entityType: 'task',
        entityId: '   ',
        resourceType: 'note',
        resourceId: '2',
      }).valid
    ).toBe(false);
  });

  it('canRoleLinkResourceType restringe operador apenas a note', () => {
    expect(canRoleLinkResourceType('operador', 'note')).toBe(true);
    expect(canRoleLinkResourceType('operador', 'file')).toBe(false);
    expect(canRoleLinkResourceType('operador', 'folder')).toBe(false);

    expect(canRoleLinkResourceType('supervisor', 'file')).toBe(true);
    expect(canRoleLinkResourceType('gerente', 'folder')).toBe(true);
    expect(canRoleLinkResourceType('admin', 'note')).toBe(true);
  });

  it('getResourceFilePreviewInfo classifica mídias e bloqueia HTML/XML/JS ativos', () => {
    expect(getResourceFilePreviewInfo('foto.png', 'image/png')).toEqual({
      previewable: true,
      previewType: 'image',
    });
    expect(getResourceFilePreviewInfo('manual.pdf', 'application/pdf')).toEqual({
      previewable: true,
      previewType: 'pdf',
    });
    expect(getResourceFilePreviewInfo('dados.csv', 'text/csv')).toEqual({
      previewable: true,
      previewType: 'text',
    });
    expect(getResourceFilePreviewInfo('audio.mp3', 'audio/mpeg')).toEqual({
      previewable: true,
      previewType: 'audio',
    });
    expect(getResourceFilePreviewInfo('video.mp4', 'video/mp4')).toEqual({
      previewable: true,
      previewType: 'video',
    });
    expect(getResourceFilePreviewInfo('pagina.html', 'text/html')).toEqual({
      previewable: false,
      previewType: null,
    });
    expect(getResourceFilePreviewInfo('script.js', 'application/javascript')).toEqual({
      previewable: false,
      previewType: null,
    });
    expect(getResourceFilePreviewInfo('planilha.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toEqual({
      previewable: false,
      previewType: null,
    });
  });

  it('canManageTaskResourceLinks permite admin, criador e responsável pela tarefa', () => {
    const task = {
      createdById: 'sup-1',
      assigneeId: 'op-1',
      assigneeRole: 'operador' as const,
      assigneeSupervisorId: 'sup-1',
    };

    expect(canManageTaskResourceLinks(adminUser, task)).toBe(true);
    expect(canManageTaskResourceLinks(supervisorUser, task)).toBe(true);
    expect(canManageTaskResourceLinks(operatorUser, task)).toBe(true);

    const otherOperator: AuthUser = {
      ...operatorUser,
      id: 'op-2',
      username: 'operador2',
    };
    expect(canManageTaskResourceLinks(otherOperator, task)).toBe(false);

    const managerUser: AuthUser = {
      ...supervisorUser,
      id: 'ger-1',
      username: 'gerente',
      displayName: 'Gerente',
      role: 'gerente',
    };
    const otherSupervisor: AuthUser = {
      ...supervisorUser,
      id: 'sup-2',
      username: 'supervisor2',
      displayName: 'Outro Supervisor',
    };
    const syncedTaskByAdmin = {
      createdById: 'admin-1',
      assigneeId: 'op-1',
      assigneeRole: 'operador' as const,
      assigneeSupervisorId: 'sup-1',
      demandId: 'dem-synced-1',
    };
    expect(canManageTaskResourceLinks(managerUser, syncedTaskByAdmin)).toBe(true);
    expect(canManageTaskResourceLinks(supervisorUser, syncedTaskByAdmin)).toBe(true);
    expect(canManageTaskResourceLinks(otherSupervisor, syncedTaskByAdmin)).toBe(false);
    expect(canManageTaskResourceLinks(otherOperator, syncedTaskByAdmin)).toBe(false);
  });
});
