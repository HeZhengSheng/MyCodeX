import { useAtomValue } from "@effect/atom-react";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import {
  AuthSettingsWriteScope,
  DEFAULT_SERVER_SETTINGS,
  type ContextMenuItem,
  type ContextMenuSource,
  type EnvironmentId,
  type ServerConfig,
  type SidebarProjectSection,
  type SidebarProjectSectionChange,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useRef, useState, type DragEvent } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { readLocalApi } from "../../localApi";
import { randomUUID } from "~/lib/utils";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useUiStateStore } from "../../uiStateStore";

export const UNASSIGNED_PROJECT_SECTION = "unassigned";
export const CREATE_PROJECT_SECTION_ITEM = "create-project-section";

const DRAG_TYPE = "application/x-mxcode-project-section";
const readSections = (config: ServerConfig | null) =>
  config?.settings.sidebarProjectSections ?? DEFAULT_SERVER_SETTINGS.sidebarProjectSections;
const supportsSections = (config: ServerConfig | null) =>
  config?.environment.capabilities.sidebarProjectSections === true;

type SectionEdit = {
  environmentId: EnvironmentId | null;
  id: string;
  name: string;
  saving: boolean;
} & ({ kind: "create"; projectKey?: string } | { kind: "rename" });

export function useSidebarProjectSections(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const configAtom = serverEnvironment.configValueAtom(environmentId);
  const sections = useAtomValue(configAtom, readSections);
  const supported = useAtomValue(configAtom, supportsSections);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canEdit = supported && canWriteSettings;
  const save = useAtomCommand(serverEnvironment.updateSettings, {
    label: "project section update",
    reportFailure: true,
  });
  const [activeEdit, setEdit] = useState<SectionEdit | null>(null);
  const edit = activeEdit?.environmentId === environmentId ? activeEdit : null;
  const editSaving = useRef(false);
  const collapsedIds = useUiStateStore((state) => state.collapsedSidebarProjectSectionIds);
  const setCollapsed = useUiStateStore((state) => state.setSidebarProjectSectionCollapsed);
  const sectionIdByProject = new Map<string, string>();
  for (const section of sections) {
    for (const key of section.projectKeys) sectionIdByProject.set(key, section.id);
  }

  const canEditEnvironment = useStableCallback(
    (target: EnvironmentId | null) => canEdit && target === environmentId,
  );
  const changeSection = async (change: SidebarProjectSectionChange) => {
    if (environmentId === null || !canEditEnvironment(environmentId)) return false;
    const result = await save({
      environmentId,
      input: { patch: { changeSidebarProjectSection: change } },
    });
    return result._tag === "Success";
  };
  const startCreate = useStableCallback((projectKey?: string) => {
    if (!canEdit || editSaving.current) return;
    setEdit({
      kind: "create",
      environmentId,
      id: randomUUID(),
      name: "",
      saving: false,
      ...(projectKey === undefined ? {} : { projectKey }),
    });
  });
  const saveName = async () => {
    if (!edit || editSaving.current) return;
    const name = edit.name.trim();
    if (!name) return;
    editSaving.current = true;
    setEdit({ ...edit, saving: true });
    const success = await changeSection(
      edit.kind === "create"
        ? {
            kind: "create",
            id: edit.id,
            name,
            ...(edit.projectKey === undefined ? {} : { projectKey: edit.projectKey }),
          }
        : { kind: "rename", id: edit.id, name },
    );
    editSaving.current = false;
    setEdit(success ? null : { ...edit, saving: false });
  };

  const openSectionMenu = useStableCallback(
    async (
      section: SidebarProjectSection,
      position: { x: number; y: number },
      source: ContextMenuSource,
    ) => {
      const api = readLocalApi();
      if (!api || !canEdit) return;
      const index = sections.findIndex(({ id }) => id === section.id);
      const previous = sections[index - 1];
      const following = sections[index + 1];
      const result = await settlePromise(() =>
        api.contextMenu.show(
          [
            { id: "rename", label: gt("Rename section") },
            { id: "up", label: gt("Move section up"), disabled: !previous },
            { id: "down", label: gt("Move section down"), disabled: !following },
            { id: "delete", label: gt("Delete section"), destructive: true, separatorBefore: true },
          ],
          position,
          source,
        ),
      );
      if (result._tag === "Failure" || !canEditEnvironment(environmentId)) return;
      if (result.value === "rename" && !editSaving.current) {
        setEdit({
          kind: "rename",
          environmentId,
          id: section.id,
          name: section.name,
          saving: false,
        });
      }
      if (result.value === "delete") {
        const isEmpty = section.projectKeys.length === 0;
        const confirmed =
          isEmpty ||
          (await api.dialogs.confirm(
            gt("Delete {name}? Its projects will move to the unassigned list.", {
              name: section.name,
            }),
          ));
        if (confirmed && (await changeSection({ kind: "delete", id: section.id }))) {
          setCollapsed(section.id, false);
        }
      }
      const target =
        result.value === "up" ? previous : result.value === "down" ? following : undefined;
      if (target) {
        await changeSection({
          kind: "reorder",
          id: section.id,
          targetId: target.id,
          position: result.value === "up" ? "before" : "after",
        });
      }
    },
  );

  const projectMenu = (projectKey: string): ContextMenuItem[] => {
    if (!canEdit) return [];
    const assigned = sectionIdByProject.get(projectKey);
    return [
      {
        id: "project-section-menu",
        label: gt("Move to section"),
        children: [
          ...sections.map(({ id, name }) => ({
            id: `move-to-project-section:${id}`,
            label: name,
            checked: assigned === id,
          })),
          ...(assigned === undefined
            ? []
            : [{ id: "remove-from-project-section", label: gt("Remove from section") }]),
          {
            id: CREATE_PROJECT_SECTION_ITEM,
            label: gt("New section"),
            separatorBefore: sections.length > 0,
          },
        ],
      },
    ];
  };
  const handleProjectMenu = useStableCallback(
    (projectKey: string, action: string | null, target: EnvironmentId | null) => {
      if (!canEditEnvironment(target)) return;
      if (action === CREATE_PROJECT_SECTION_ITEM) startCreate(projectKey);
      else if (action === "remove-from-project-section") {
        void changeSection({ kind: "move-project", projectKey, sectionId: null });
      } else if (action?.startsWith("move-to-project-section:")) {
        const sectionId = action.slice("move-to-project-section:".length);
        if (sectionId !== sectionIdByProject.get(projectKey)) {
          void changeSection({ kind: "move-project", projectKey, sectionId });
        }
      }
    },
  );

  const drag = useRef<{
    kind: "project" | "section";
    id: string;
    environmentId: EnvironmentId | null;
  } | null>(null);
  const highlighted = useRef<HTMLElement | null>(null);
  const clearDropTarget = () => {
    highlighted.current?.removeAttribute("data-project-section-drop");
    highlighted.current = null;
  };
  const endDrag = useStableCallback(() => {
    drag.current = null;
    clearDropTarget();
  });
  const startDrag = useStableCallback(
    (event: DragEvent<HTMLElement>, kind: "project" | "section", id: string) => {
      if (!canEdit || edit !== null) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.setData(DRAG_TYPE, id);
      event.dataTransfer.effectAllowed = "move";
      drag.current = { kind, id, environmentId };
    },
  );
  const startProjectDrag = useStableCallback((event: DragEvent<HTMLElement>) => {
    const projectKey = event.currentTarget.dataset.projectDragKey;
    if (projectKey !== undefined) startDrag(event, "project", projectKey);
  });
  const resolveDrop = (event: DragEvent) => {
    const dragged = drag.current;
    if (
      !dragged ||
      !canEditEnvironment(dragged.environmentId) ||
      !(event.target instanceof Element) ||
      !event.dataTransfer.types.includes(DRAG_TYPE)
    )
      return;
    const target = event.target.closest<HTMLElement>("[data-sidebar-project-section]");
    const id = target?.dataset.sidebarProjectSection;
    if (!target || !id) return;
    if (dragged.kind === "project") {
      const sectionId = id === UNASSIGNED_PROJECT_SECTION ? null : id;
      if ((sectionIdByProject.get(dragged.id) ?? null) === sectionId) return;
      return {
        target,
        indicator: "move",
        change: { kind: "move-project", projectKey: dragged.id, sectionId },
      } as const;
    }
    if (
      id === dragged.id ||
      id === UNASSIGNED_PROJECT_SECTION ||
      !target.dataset.sidebarSectionHeader
    )
      return;
    const rect = target.getBoundingClientRect();
    const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
    return {
      target,
      indicator: position,
      change: { kind: "reorder", id: dragged.id, targetId: id, position },
    } as const;
  };
  const onDragOver = (event: DragEvent) => {
    const drop = resolveDrop(event);
    if (drop?.target !== highlighted.current) clearDropTarget();
    if (!drop) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    drop.target.dataset.projectSectionDrop = drop.indicator;
    highlighted.current = drop.target;
  };
  const onDrop = (event: DragEvent) => {
    const drop = resolveDrop(event);
    if (!drop) return;
    event.preventDefault();
    endDrag();
    void changeSection(drop.change);
  };

  return {
    sections,
    sectionIdByProject,
    collapsedIds,
    setCollapsed,
    canEdit,
    edit,
    startCreate,
    saveName,
    cancelEdit: () => {
      if (!editSaving.current) setEdit(null);
    },
    setEditName: (name: string) => setEdit((current) => (current ? { ...current, name } : null)),
    projectMenu,
    handleProjectMenu,
    openSectionMenu,
    startDrag,
    startProjectDrag,
    endDrag,
    onDragOver,
    onDragLeave: (event: DragEvent) => {
      if (
        !(event.relatedTarget instanceof Node) ||
        !event.currentTarget.contains(event.relatedTarget)
      ) {
        clearDropTarget();
      }
    },
    onDrop,
  };
}
