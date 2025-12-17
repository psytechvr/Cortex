import { AlertCircle, CheckCircle, Info, X, AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";

interface AlertModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  message: string;
  variant?: "success" | "error" | "warning" | "info";
}

export default function AlertModal({
  isOpen,
  onClose,
  title,
  message,
  variant = "info",
}: AlertModalProps) {
  const { t } = useTranslation();
  if (!isOpen) return null;

  const variantStyles = {
    success: {
      icon: CheckCircle,
      iconColor: "text-green-600",
      bgColor: "bg-green-50",
      borderColor: "border-green-200",
      titleColor: "text-green-900",
      textColor: "text-green-800",
    },
    error: {
      icon: AlertCircle,
      iconColor: "text-red-600",
      bgColor: "bg-red-50",
      borderColor: "border-red-200",
      titleColor: "text-red-900",
      textColor: "text-red-800",
    },
    warning: {
      icon: AlertTriangle,
      iconColor: "text-yellow-600",
      bgColor: "bg-yellow-50",
      borderColor: "border-yellow-200",
      titleColor: "text-yellow-900",
      textColor: "text-yellow-800",
    },
    info: {
      icon: Info,
      iconColor: "text-blue-600",
      bgColor: "bg-blue-50",
      borderColor: "border-blue-200",
      titleColor: "text-blue-900",
      textColor: "text-blue-800",
    },
  };

  const styles = variantStyles[variant];
  const Icon = styles.icon;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50" onClick={onClose}>
      <div 
        className={`${styles.bgColor} ${styles.borderColor} border rounded-lg shadow-xl max-w-md w-full mx-4 animate-in fade-in zoom-in duration-200`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-6">
          <div className="flex items-start gap-4">
            <Icon className={`w-6 h-6 ${styles.iconColor} flex-shrink-0 mt-0.5`} />
            <div className="flex-1 min-w-0">
              {title && (
                <h3 className={`text-lg font-semibold ${styles.titleColor} mb-2`}>{title}</h3>
              )}
              <p className={`text-sm ${styles.textColor} whitespace-pre-line`}>{message}</p>
            </div>
            <button
              onClick={onClose}
              className={`${styles.iconColor} hover:opacity-70 transition-opacity flex-shrink-0`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          
          <div className="mt-4 flex justify-end">
            <button
              onClick={onClose}
              className={`px-4 py-2 text-sm font-medium ${styles.textColor} ${styles.bgColor} border ${styles.borderColor} rounded-lg hover:opacity-90 transition-opacity`}
            >
              {t("common.ok")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

