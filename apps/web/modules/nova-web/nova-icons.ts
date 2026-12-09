// Animated icons ported from movingicons.dev (via the moving-icons-react
// package, MIT). Names without an animated equivalent fall back to the
// static lucide-react icon so every import keeps working.
import { createElement, type ComponentType } from "react"
import type { LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  Activity as _Activity,
  ArrowDown as _ArrowDown,
  ArrowDownLeft as _ArrowDownLeft,
  ArrowLeft as _ArrowLeft,
  ArrowUp as _ArrowUp,
  ArrowUpRight as _ArrowUpRight,
  Bell as _Bell,
  CalendarDays as _CalendarDays,
  Check as _Check,
  ChevronDown as _ChevronDown,
  ChevronRight as _ChevronRight,
  ChevronUp as _ChevronUp,
  CircleCheck as _CircleCheck,
  Clock3 as _Clock3,
  Copy as _Copy,
  Cpu as _Cpu,
  Diff as _Diff,
  FileText as _FileText,
  FolderPlus as _FolderPlus,
  Gauge as _Gauge,
  House as _House,
  Keyboard as _Keyboard,
  LayoutDashboard as _LayoutDashboard,
  ListTodo as _ListTodo,
  LogOut as _LogOut,
  MailCheck as _MailCheck,
  Maximize2 as _Maximize2,
  MessageSquare as _MessageSquare,
  Minimize2 as _Minimize2,
  PanelLeft as _PanelLeft,
  PanelRight as _PanelRight,
  PanelRightClose as _PanelRightClose,
  Pencil as _Pencil,
  Play as _Play,
  Plus as _Plus,
  RefreshCw as _RefreshCw,
  RotateCcw as _RotateCcw,
  Search as _Search,
  ShieldCheck as _ShieldCheck,
  Sparkles as _Sparkles,
  SquarePen as _SquarePen,
  Terminal as _Terminal,
  Trash2 as _Trash2,
  Upload as _Upload,
  UserRound as _UserRound,
  Users as _Users,
  X as _X,
} from "moving-icons-react"

type MovingIconProps = {
  color?: string
  size?: number
  strokeWidth?: number
  animate?: boolean
  className?: string
}

type MovingIcon = ComponentType<MovingIconProps>

export type NovaIconProps = MovingIconProps & {
  "aria-hidden"?: boolean | "true" | "false"
  "aria-label"?: string
}

export type NovaIcon = ComponentType<NovaIconProps>

function animatedIcon(Icon: MovingIcon): NovaIcon {
  function AnimatedIcon({
    color,
    size,
    strokeWidth,
    animate,
    className,
    "aria-hidden": ariaHidden,
    "aria-label": ariaLabel,
  }: NovaIconProps) {
    const label = ariaLabel?.trim() ? ariaLabel : undefined
    const hidden =
      ariaHidden === true ||
      ariaHidden === "true" ||
      (!label && ariaHidden !== false && ariaHidden !== "false")
    return createElement(
      "span",
      {
        // moving-icons renders a bare <svg> inside .moving-icon whose size is
        // driven by this wrapper, so it needs an explicit box — menus re-size
        // it via [data-nova-icon] since [&_svg] cannot reach past the wrapper.
        "data-nova-icon": "",
        className: cn(
          "inline-flex size-4 shrink-0 items-center justify-center",
          className,
        ),
        style:
          typeof size === "number" ? { width: size, height: size } : undefined,
        "aria-hidden": hidden,
        role: label ? "img" : undefined,
        "aria-label": label,
      },
      createElement(Icon, {
        color,
        size,
        strokeWidth,
        animate,
        className: "size-full",
      }),
    )
  }
  AnimatedIcon.displayName = `Animated(${Icon.displayName ?? "Icon"})`
  return AnimatedIcon
}

export const Activity = animatedIcon(_Activity)
export const ArrowDown = animatedIcon(_ArrowDown)
export const ArrowDownLeft = animatedIcon(_ArrowDownLeft)
export const ArrowLeft = animatedIcon(_ArrowLeft)
export const ArrowUp = animatedIcon(_ArrowUp)
export const ArrowUpRight = animatedIcon(_ArrowUpRight)
export const Bell = animatedIcon(_Bell)
export const CalendarDays = animatedIcon(_CalendarDays)
export const Check = animatedIcon(_Check)
export const ChevronDown = animatedIcon(_ChevronDown)
export const ChevronRight = animatedIcon(_ChevronRight)
export const ChevronUp = animatedIcon(_ChevronUp)
export const CircleCheck = animatedIcon(_CircleCheck)
export const Clock3 = animatedIcon(_Clock3)
export const Copy = animatedIcon(_Copy)
export const Cpu = animatedIcon(_Cpu)
export const Diff = animatedIcon(_Diff)
export const FileText = animatedIcon(_FileText)
export const FolderPlus = animatedIcon(_FolderPlus)
export const Gauge = animatedIcon(_Gauge)
export const House = animatedIcon(_House)
export const Keyboard = animatedIcon(_Keyboard)
export const LayoutDashboard = animatedIcon(_LayoutDashboard)
export const ListTodo = animatedIcon(_ListTodo)
export const LogOut = animatedIcon(_LogOut)
export const MailCheck = animatedIcon(_MailCheck)
export const Maximize2 = animatedIcon(_Maximize2)
export const MessageSquare = animatedIcon(_MessageSquare)
export const Minimize2 = animatedIcon(_Minimize2)
export const PanelLeft = animatedIcon(_PanelLeft)
export const PanelRight = animatedIcon(_PanelRight)
export const PanelRightClose = animatedIcon(_PanelRightClose)
export const Pencil = animatedIcon(_Pencil)
export const Play = animatedIcon(_Play)
export const Plus = animatedIcon(_Plus)
export const RefreshCw = animatedIcon(_RefreshCw)
export const RotateCcw = animatedIcon(_RotateCcw)
export const Search = animatedIcon(_Search)
export const ShieldCheck = animatedIcon(_ShieldCheck)
export const Sparkles = animatedIcon(_Sparkles)
export const SquarePen = animatedIcon(_SquarePen)
export const Terminal = animatedIcon(_Terminal)
export const Trash2 = animatedIcon(_Trash2)
export const Upload = animatedIcon(_Upload)
export const UserRound = animatedIcon(_UserRound)
export const Users = animatedIcon(_Users)
export const X = animatedIcon(_X)

export {
  Archive,
  AlertTriangle,
  ArrowDownUp,
  AtSign,
  AudioLines,
  BellOff,
  Bot,
  Brain,
  Bug,
  Circle,
  CircleDot,
  CircleUserRound,
  Cloud,
  Code2,
  Columns2,
  CreditCard,
  Database,
  Ellipsis,
  ExternalLink,
  Eye,
  File,
  FileCode2,
  FileDiff,
  FileImage,
  FileJson,
  Filter,
  Folder,
  FolderGit2,
  FolderInput,
  FolderOpen,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Github,
  Globe,
  Hand,
  HelpCircle,
  Home,
  Image,
  Inbox,
  Info,
  Laptop,
  Link2,
  List,
  Loader2,
  Mail,
  Menu,
  Monitor,
  MoreHorizontal,
  Palette,
  Pause,
  Pin,
  Plug,
  Receipt,
  RefreshCcw,
  Save,
  Server,
  Settings2,
  Shield,
  SlidersHorizontal,
  Slack,
  Square,
  VolumeX,
  Wallet,
  Wrench,
  Zap,
} from "lucide-react"

export type { LucideIcon }
