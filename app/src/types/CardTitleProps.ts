import type { CardProps } from "./CardProps";

/** What the left side of a Card's header shows: icon, heading and meta line. */
export interface CardTitleProps {
  title: CardProps["title"] | undefined;
  description: CardProps["description"] | undefined;
  icon: CardProps["icon"] | undefined;
  headingLevel: NonNullable<CardProps["headingLevel"]>;
}
