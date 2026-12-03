import { PixelIcon, type IconName, type PixelIconProps } from './PixelIcon';

type IconProps = Omit<PixelIconProps, 'name'>;

/** Builds an icon component with the same call shape the app already uses (className sizing, aria props). */
function make(name: IconName, label: string): (props: IconProps) => React.JSX.Element {
  const Icon = (props: IconProps): React.JSX.Element => <PixelIcon name={name} {...props} />;
  Icon.displayName = label;
  return Icon;
}

export const ArrowDownRight = make('arrowDown', 'ArrowDownRight');
export const ArrowUpRight = make('arrowUp', 'ArrowUpRight');
export const ArrowDownToLine = make('downToLine', 'ArrowDownToLine');
export const ArrowLeft = make('arrowLeft', 'ArrowLeft');
export const ArrowRight = make('arrowRight', 'ArrowRight');
export const Ban = make('ban', 'Ban');
export const BookOpenText = make('book', 'BookOpenText');
export const BrainCircuit = make('robot', 'BrainCircuit');
export const Check = make('check', 'Check');
export const CheckCheck = make('check', 'CheckCheck');
export const ChevronDown = make('chevDown', 'ChevronDown');
export const ChevronRight = make('chevRight', 'ChevronRight');
export const CircleAlert = make('alert', 'CircleAlert');
export const CircleCheck = make('ok', 'CircleCheck');
export const CircleDashed = make('dashed', 'CircleDashed');
export const CircleX = make('err', 'CircleX');
export const Clock = make('clock', 'Clock');
export const Compass = make('compass', 'Compass');
export const Copy = make('copy', 'Copy');
export const Download = make('download', 'Download');
export const Equal = make('equal', 'Equal');
export const Eye = make('eye', 'Eye');
export const EyeOff = make('eyeOff', 'EyeOff');
export const FileSearch = make('fileSearch', 'FileSearch');
export const GitCompareArrows = make('compare', 'GitCompareArrows');
export const History = make('history', 'History');
export const Info = make('info', 'Info');
export const KeyRound = make('key', 'KeyRound');
export const LayoutDashboard = make('window', 'LayoutDashboard');
export const ListFilter = make('filter', 'ListFilter');
/** The busy indicator is an hourglass that flips (see .animate-spin in the design system). */
export const Loader2 = make('hourglass', 'Loader2');
export const Lock = make('lock', 'Lock');
export const MessageSquare = make('speech', 'MessageSquare');
export const Minus = make('minus', 'Minus');
export const MousePointer2 = make('pointer', 'MousePointer2');
export const Newspaper = make('doc', 'Newspaper');
export const OctagonAlert = make('stop', 'OctagonAlert');
export const Pause = make('pause', 'Pause');
export const PauseCircle = make('pause', 'PauseCircle');
export const Play = make('play', 'Play');
export const Radar = make('globe', 'Radar');
export const RefreshCcw = make('refresh', 'RefreshCcw');
export const RotateCcw = make('refresh', 'RotateCcw');
export const Search = make('search', 'Search');
export const Settings = make('gear', 'Settings');
export const Sparkles = make('star', 'Sparkles');
export const SquareTerminal = make('terminal', 'SquareTerminal');
export const Trash2 = make('trash', 'Trash2');
export const TriangleAlert = make('warn', 'TriangleAlert');
export const Wand2 = make('wand', 'Wand2');
export const Wrench = make('wrench', 'Wrench');
export const X = make('x', 'X');
export const Zap = make('bolt', 'Zap');
