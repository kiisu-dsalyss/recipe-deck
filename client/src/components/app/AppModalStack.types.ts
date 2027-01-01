import type {
  AppSettingsPayload,
  AppSettingsSaveBody,
  CurrentRecipeState,
} from "../../api/client";
import type {
  RecipeDeckPathsPayload,
  RecipeListItem,
  StackComponentId,
  StackStatusPayload,
} from "../../../../types/index.js";
import type { StackConfirm } from "./StackConfirmModals";

export interface AppModalStackProps {
  helpOpen: boolean;
  onCloseHelp: () => void;
  stackOpen: boolean;
  onCloseStack: () => void;
  stackStatus: StackStatusPayload | null;
  stackStatusLoading: boolean;
  stackStatusError: string | null;
  stackLogText: string;
  onRefreshStack: () => void;
  onRequestStackUpdate: (target: "all" | StackComponentId[]) => void;
  onRequestStackRollback: () => void;
  onCancelStackJob: () => void;
  stackConfirm: StackConfirm | null;
  onCancelStackConfirm: () => void;
  onConfirmStackUpdate: (target: "all" | StackComponentId[]) => void;
  onConfirmStackRollback: () => void;
  serverSettingsOpen: boolean;
  onCloseServerSettings: () => void;
  appSettings: AppSettingsPayload | null;
  recipePaths: RecipeDeckPathsPayload | null;
  onSaveAppSettings: (body: AppSettingsSaveBody) => Promise<void>;
  onRestartService: () => Promise<void>;
  hfDraft: string;
  onHfDraftChange: (value: string) => void;
  onHfBlur: () => void;
  onSaveHf: () => void;
  hfTokenLoading: boolean;
  onRefreshRecipes: () => void;
  autoStartState: CurrentRecipeState | null;
  onAutoStartChange: (
    stem: string,
    autoStart: boolean,
    autoRestart: boolean,
  ) => Promise<void>;
  pendingForce: boolean;
  onCancelForce: () => void;
  onConfirmForce: () => void;
  deleteConfirmStem: string | null;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  recipes: RecipeListItem[];
  dirty: boolean;
  stem: string;
}
