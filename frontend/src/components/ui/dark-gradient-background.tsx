import type { ReactNode } from "react";
import "./dark-gradient-background.css";

interface GradientBackgroundProps {
  children?: ReactNode;
  className?: string;
}

export function GradientBackground({ children, className = "" }: GradientBackgroundProps) {
  return <div className={`gradient-background ${className}`}>{children}</div>;
}
