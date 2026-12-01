import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 117 / 56;
  return (
    <Svg
      accessibilityLabel="MyCodeX"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="0 0 117 56"
    >
      <ThemedPath
        d="M0 56V0H12L31 28L50 0H62V35L50 51V19L31 46L12 19V56H0ZM66 0H79L91 17L103 0H116L97 26L117 56H104L90 36L76 56H62L84 26L66 0Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
