import type { ImageSourcePropType } from "react-native";

import { SOURCE_CONTROL_LINK_ICON_SOURCES } from "./markdownLinkIcons.generated";

export interface MarkdownLinkIcon {
  readonly source: ImageSourcePropType;
  /** A mark drawn in the text colour takes the link's colour; a coloured mark keeps its own. */
  readonly tints: boolean;
}

const HOST_ICONS: Readonly<Record<string, string | undefined>> = {
  "bitbucket.org": "bitbucket",
  "dev.azure.com": "azure-devops",
  "git.cafe": "gitcafe",
  "github.com": "github",
  "gitlab.com": "gitlab",
};

export function markdownLinkIcon(host: string): MarkdownLinkIcon | null {
  const key = HOST_ICONS[host];
  const source = key && SOURCE_CONTROL_LINK_ICON_SOURCES[key];
  return source ? { source, tints: key === "github" || key === "gitcafe" } : null;
}
