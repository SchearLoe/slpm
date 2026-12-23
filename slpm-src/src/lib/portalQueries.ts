import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { FileRecord } from '@/types';

// ============ R3.4：客户门户（分享链接 + 交付物 + 验收单） ============
// 独立于 queries.ts 的查询层：管理端按工作区聚合（['portal', wsId]），
// 客户端免登录 token 寻址（['portal-public', token]）。

/** 文件行（含门户可见性字段；FileRecord 已合入 portalVisible/stage，此处兼容扩展） */
export type PortalFileRow = FileRecord & { portalVisible?: boolean; stage?: string };

export interface PortalShare {
  id: string;
  token: string;
  label: string;
  expiresAt: string | null;
  revokedAt: string | null;
  viewCount?: number;
  lastViewedAt?: string | null;
  createdAt?: string;
  creator?: { id: string; name: string };
}

export type PortalAcceptanceStatus = 'pending' | 'confirmed' | 'void';

export interface PortalAcceptance {
  id: string;
  title: string;
  stage: string;
  description: string;
  status: PortalAcceptanceStatus;
  fileIds: string[];
  signerName: string;
  comment: string;
  confirmedAt: string | null;
  createdAt?: string;
  creator?: { id: string; name: string };
  /** 客户端快照附带的关联交付物标题位 */
  files?: { id: string; title: string }[];
}

export interface PortalPublicData {
  share: { label: string; expiresAt: string | null };
  project: {
    id: string;
    name: string;
    stage: string;
    clientName: string;
    contractNo: string;
    planStart: string | null;
    planEnd: string | null;
    stageChangedAt: string;
    projectManager: string;
  };
  stats: {
    tasks: { total: number; done: number };
    milestones: { total: number; done: number };
    progress: number;
  };
  files: { id: string; title: string; originalName: string; mimeType: string; size: number; stage: string; createdAt: string }[];
  acceptances: PortalAcceptance[];
}

export interface PortalAdminData {
  shares: PortalShare[];
  acceptances: PortalAcceptance[];
  visibleFileCount: number;
}

const portalKey = (wsId: string | undefined) => ['portal', wsId] as const;

// ---- 客户端（免登录） ----

/** 门户页数据（token 寻址；404/403 时 query.error 携带后端 message） */
export function usePortalPublic(token: string | undefined) {
  return useQuery({
    queryKey: ['portal-public', token],
    queryFn: async () => {
      const res = await api.get<{ portal: PortalPublicData }>(`/portal/${token}`);
      return res.data.portal;
    },
    enabled: !!token,
    retry: false,
  });
}

/** 客户在线确认验收单（姓名回传） */
export function usePortalConfirm(token: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ accId, signerName, comment }: { accId: string; signerName: string; comment?: string }) => {
      const res = await api.post<{ acceptance: PortalAcceptance }>(`/portal/${token}/acceptances/${accId}/confirm`, {
        signerName,
        comment,
      });
      return res.data.acceptance;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal-public', token] }),
  });
}

// ---- 管理端（admin/pm） ----

/**
 * R3.4：指定项目的交付物列表（跟随「门户所属项目」选择器，不受当前工作区影响）。
 * 显式传 X-Workspace-Id（api 拦截器对已显式指定该头的请求不再覆盖）。
 */
export function usePortalFiles(workspaceId: string | undefined) {
  return useQuery({
    queryKey: ['portal', 'files', workspaceId],
    queryFn: async () => {
      const res = await api.get<{ files: PortalFileRow[] }>('/files', {
        headers: { 'X-Workspace-Id': workspaceId as string },
      });
      return res.data.files;
    },
    enabled: !!workspaceId,
  });
}

/** 管理台聚合：分享链接 + 验收单 + 可见交付物数 */
export function usePortalAdmin(workspaceId: string | undefined) {
  return useQuery({
    queryKey: portalKey(workspaceId),
    queryFn: async () => {
      const res = await api.get<{ portal: PortalAdminData }>(`/workspaces/${workspaceId}/portal`);
      return res.data.portal;
    },
    enabled: !!workspaceId,
  });
}

export function useCreateShare(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { label?: string; expiresDays?: number | null }) => {
      const res = await api.post<{ share: PortalShare }>(`/workspaces/${workspaceId}/portal/shares`, input);
      return res.data.share;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: portalKey(workspaceId) }),
  });
}

export function useUpdateShare(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ shareId, ...patch }: { shareId: string; label?: string; expiresDays?: number | null; revoked?: boolean }) => {
      const res = await api.patch<{ share: PortalShare }>(`/workspaces/${workspaceId}/portal/shares/${shareId}`, patch);
      return res.data.share;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: portalKey(workspaceId) }),
  });
}

export function useDeleteShare(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (shareId: string) => {
      await api.delete(`/workspaces/${workspaceId}/portal/shares/${shareId}`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: portalKey(workspaceId) }),
  });
}

export function useCreateAcceptance(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { title: string; stage?: string; description?: string; fileIds?: string[] }) => {
      const res = await api.post<{ acceptance: PortalAcceptance }>(`/workspaces/${workspaceId}/portal/acceptances`, input);
      return res.data.acceptance;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: portalKey(workspaceId) });
      qc.invalidateQueries({ queryKey: ['files'] });
    },
  });
}

export function useUpdateAcceptance(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ accId, ...patch }: { accId: string; title?: string; stage?: string; description?: string; fileIds?: string[]; status?: 'pending' | 'void' }) => {
      const res = await api.patch<{ acceptance: PortalAcceptance }>(`/workspaces/${workspaceId}/portal/acceptances/${accId}`, patch);
      return res.data.acceptance;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: portalKey(workspaceId) }),
  });
}

export function useDeleteAcceptance(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (accId: string) => {
      await api.delete(`/workspaces/${workspaceId}/portal/acceptances/${accId}`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: portalKey(workspaceId) }),
  });
}

/** 交付物客户可见性 / 阶段归属（同步刷新文件归档列表） */
export function useSetFileVisible(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ fileId, portalVisible, stage }: { fileId: string; portalVisible?: boolean; stage?: string }) => {
      const res = await api.patch<{ file: { id: string; title: string; portalVisible: boolean; stage: string } }>(
        `/workspaces/${workspaceId}/portal/files/${fileId}`,
        { portalVisible, stage },
      );
      return res.data.file;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: portalKey(workspaceId) });
      qc.invalidateQueries({ queryKey: ['portal', 'files', workspaceId] });
      qc.invalidateQueries({ queryKey: ['files'] });
    },
  });
}