import { useState, useEffect } from "react";
import { useMutation, useQueryClient, useQuery } from "@tanstack/react-query";
import { X, CheckCircle, UserPlus, Trash2, Pencil } from "lucide-react";
import type { Assessment, User } from "@shared/schema";
import AlertModal from "../common/AlertModal";
import { useCurrentUser } from "../../hooks/useCurrentUser";

interface AssessmentSettingsModalProps {
  assessment: Assessment;
  onClose: () => void;
}

interface UserWithRole extends Omit<User, "password"> {
  clientRole: string;
}

export default function AssessmentSettingsModal({ assessment, onClose }: AssessmentSettingsModalProps) {
  const [showSuccess, setShowSuccess] = useState(false);
  const [alert, setAlert] = useState<{ message: string; variant?: "success" | "error" | "warning" | "info" } | null>(null);
  const queryClient = useQueryClient();
  const { data: currentUser } = useCurrentUser();
  
  // Check if user can edit settings (only Editors and above)
  const userRole = currentUser?.clientRole || currentUser?.role;
  const canEditSettings = userRole === "owner" || userRole === "admin" || userRole === "editor";

  // Fetch the latest assessment data to ensure we have the most up-to-date settings
  const { data: currentAssessment, isLoading } = useQuery<Assessment>({
    queryKey: ["assessment", assessment.id],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch(`/api/admin/assessments/${assessment.id}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) throw new Error("Failed to fetch assessment");
      return res.json();
    },
    // Use the passed assessment as initial data
    initialData: assessment,
    // Refetch when the modal opens to get latest data
    refetchOnMount: true,
  });

  const [enableProctoring, setEnableProctoring] = useState(
    currentAssessment?.settings?.enableProctoring ?? false
  );
  const [requireFullScreen, setRequireFullScreen] = useState(
    currentAssessment?.settings?.requireFullScreen ?? false
  );
  const [requireSingleScreen, setRequireSingleScreen] = useState(
    currentAssessment?.settings?.requireSingleScreen ?? false
  );
  const [passMark, setPassMark] = useState(
    currentAssessment?.settings?.passMark?.toString() ?? ""
  );
  const [enableAutomaticAIGrading, setEnableAutomaticAIGrading] = useState(
    currentAssessment?.settings?.enableAutomaticAIGrading ?? false
  );
  const [enableLivenessCheck, setEnableLivenessCheck] = useState(
    currentAssessment?.settings?.enableLivenessCheck ?? false
  );
  const [livenessMaxAttempts, setLivenessMaxAttempts] = useState(
    currentAssessment?.settings?.livenessMaxAttempts?.toString() ?? "3"
  );
  const [livenessPassThreshold, setLivenessPassThreshold] = useState(
    currentAssessment?.settings?.livenessPassThreshold?.toString() ?? "0.6"
  );
  const [isEditingName, setIsEditingName] = useState(false);
  const [assessmentName, setAssessmentName] = useState(currentAssessment?.name || "");

  // Update state when assessment data is fetched or changes
  useEffect(() => {
    if (currentAssessment) {
      setEnableProctoring(currentAssessment.settings?.enableProctoring ?? false);
      setRequireFullScreen(currentAssessment.settings?.requireFullScreen ?? false);
      setRequireSingleScreen(currentAssessment.settings?.requireSingleScreen ?? false);
      setPassMark(currentAssessment.settings?.passMark?.toString() ?? "");
      setEnableAutomaticAIGrading(currentAssessment.settings?.enableAutomaticAIGrading ?? false);
      setEnableLivenessCheck(currentAssessment.settings?.enableLivenessCheck ?? false);
      setLivenessMaxAttempts(currentAssessment.settings?.livenessMaxAttempts?.toString() ?? "3");
      setLivenessPassThreshold(currentAssessment.settings?.livenessPassThreshold?.toString() ?? "0.6");
      setAssessmentName(currentAssessment.name || "");
    }
  }, [currentAssessment]);

  const updateSettings = useMutation({
    mutationFn: async (settings: Assessment["settings"]) => {
      const token = localStorage.getItem("token");
      const res = await fetch(`/api/admin/assessments/${currentAssessment?.id || assessment.id}/settings`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ settings }),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Failed to update settings" }));
        throw new Error(errorData.error || `Failed to update settings: ${res.status}`);
      }

      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["assessment", assessment.id] });
      queryClient.invalidateQueries({ queryKey: ["assessment"] }); // Invalidate all assessment queries (including publicUrl queries)
      queryClient.invalidateQueries({ queryKey: ["assessments"] }); // Invalidate assessments list
      setShowSuccess(true);
      setTimeout(() => {
        setShowSuccess(false);
        onClose();
      }, 1500);
    },
    onError: (error) => {
      console.error("Error updating settings:", error);
      setAlert({ message: `Failed to save settings: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  const updateAssessmentName = useMutation({
    mutationFn: async (name: string) => {
      const token = localStorage.getItem("token");
      const res = await fetch(`/api/admin/assessments/${currentAssessment?.id || assessment.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name }),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Failed to update assessment name" }));
        throw new Error(errorData.error || `Failed to update assessment name: ${res.status}`);
      }

      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["assessment", assessment.id] });
      queryClient.invalidateQueries({ queryKey: ["assessments"] });
      setIsEditingName(false);
      setAlert({ message: "Assessment name updated successfully", variant: "success" });
      setTimeout(() => setAlert(null), 2000);
    },
    onError: (error) => {
      console.error("Error updating assessment name:", error);
      setAlert({ message: `Failed to update name: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  // Fetch users (only Editors and Viewers need explicit permissions)
  const { data: users = [] } = useQuery<UserWithRole[]>({
    queryKey: ["users"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/admin/users", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return [];
      return res.json();
    },
  });

  // Fetch current permissions for this assessment
  const { data: assessmentPermissions = [] } = useQuery({
    queryKey: ["assessment-permissions", assessment.id],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const permissions: any[] = [];
      for (const user of users.filter(u => u.clientRole === "editor" || u.clientRole === "viewer")) {
        const res = await fetch(`/api/admin/users/${user.id}/permissions`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        if (res.ok) {
          const userPerms = await res.json();
          const assessmentPerm = userPerms.find((p: any) => p.resourceType === "assessment" && p.resourceId === assessment.id);
          if (assessmentPerm) {
            permissions.push({ ...assessmentPerm, userId: user.id, user });
          }
        }
      }
      return permissions;
    },
    enabled: users.length > 0,
  });

  // Grant access to user
  const grantAccess = useMutation({
    mutationFn: async (userId: string) => {
      const token = localStorage.getItem("token");
      const res = await fetch(`/api/admin/users/${userId}/permissions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          resourceType: "assessment",
          resourceId: assessment.id,
          permission: "view", // Editors and Viewers get "view" permission, which allows edit/review based on role
        }),
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({ error: "Failed to grant access" }));
        throw new Error(error.error || "Failed to grant access");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assessment-permissions", assessment.id] });
      queryClient.invalidateQueries({ queryKey: ["user-permissions"] });
      setAlert({ message: "Access granted successfully", variant: "success" });
      setTimeout(() => setAlert(null), 2000);
    },
    onError: (error) => {
      setAlert({ message: error instanceof Error ? error.message : "Failed to grant access", variant: "error" });
    },
  });

  // Revoke access from user
  const revokeAccess = useMutation({
    mutationFn: async ({ userId, permissionId }: { userId: string; permissionId: string }) => {
      const token = localStorage.getItem("token");
      const res = await fetch(`/api/admin/users/${userId}/permissions/${permissionId}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({ error: "Failed to revoke access" }));
        throw new Error(error.error || "Failed to revoke access");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assessment-permissions", assessment.id] });
      queryClient.invalidateQueries({ queryKey: ["user-permissions"] });
      setAlert({ message: "Access revoked successfully", variant: "success" });
      setTimeout(() => setAlert(null), 2000);
    },
    onError: (error) => {
      setAlert({ message: error instanceof Error ? error.message : "Failed to revoke access", variant: "error" });
    },
  });

  const handleSave = () => {
    const passMarkValue = passMark.trim() ? parseInt(passMark, 10) : undefined;
    updateSettings.mutate({
      ...currentAssessment?.settings,
      enableProctoring,
      requireFullScreen,
      requireSingleScreen,
      passMark: passMarkValue && !isNaN(passMarkValue) ? Math.max(0, Math.min(100, passMarkValue)) : undefined,
      enableAutomaticAIGrading,
      enableLivenessCheck,
      livenessMaxAttempts: livenessMaxAttempts.trim() ? parseInt(livenessMaxAttempts, 10) : undefined,
      livenessPassThreshold: livenessPassThreshold.trim() ? parseFloat(livenessPassThreshold) : undefined,
    });
  };

  if (isLoading) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
        <div className="bg-white rounded-lg shadow-xl p-6">
          <p>Loading settings...</p>
        </div>
      </div>
    );
  }

  // If user is a Viewer, show access denied message
  if (!canEditSettings) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
        <div className="bg-white rounded-lg shadow-xl p-6 max-w-md w-full mx-4">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-gray-900">
              Access Denied
            </h3>
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-gray-600"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="p-4 bg-red-50 border border-red-200 rounded-lg">
            <p className="text-sm text-red-800">
              You do not have permission to edit Assessment Settings. Only Editors, Admins, and Owners can edit settings.
            </p>
          </div>
          <div className="mt-4 flex justify-end">
            <button
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }

  const editorsAndViewers = users.filter(u => u.clientRole === "editor" || u.clientRole === "viewer");
  const usersWithAccess = assessmentPermissions.map((p: any) => p.userId);
  const usersWithoutAccess = editorsAndViewers.filter(u => !usersWithAccess.includes(u.id));

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60]">
      <div className="bg-white rounded-lg shadow-xl p-6 max-w-2xl w-full mx-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900">
            Assessment Settings
          </h3>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {showSuccess ? (
          <div className="flex items-center gap-3 p-4 bg-green-50 border border-green-200 rounded-lg">
            <CheckCircle className="w-5 h-5 text-green-600 flex-shrink-0" />
            <p className="text-sm font-medium text-green-900">
              Settings saved successfully!
            </p>
          </div>
        ) : (
          <div className="space-y-4">
                    {/* Assessment Name */}
                    <div>
                      <label className="block text-sm font-medium text-gray-900 mb-2">
                        Assessment Name
                      </label>
                      {isEditingName ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={assessmentName}
                            onChange={(e) => setAssessmentName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                if (assessmentName.trim() && assessmentName.trim() !== currentAssessment?.name) {
                                  updateAssessmentName.mutate(assessmentName.trim());
                                } else {
                                  setIsEditingName(false);
                                  setAssessmentName(currentAssessment?.name || "");
                                }
                              } else if (e.key === "Escape") {
                                setIsEditingName(false);
                                setAssessmentName(currentAssessment?.name || "");
                              }
                            }}
                            className="flex-1 px-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                            autoFocus
                            disabled={updateAssessmentName.isPending}
                          />
                          <button
                            onClick={() => {
                              if (assessmentName.trim() && assessmentName.trim() !== currentAssessment?.name) {
                                updateAssessmentName.mutate(assessmentName.trim());
                              } else {
                                setIsEditingName(false);
                                setAssessmentName(currentAssessment?.name || "");
                              }
                            }}
                            disabled={updateAssessmentName.isPending || !assessmentName.trim()}
                            className="px-3 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {updateAssessmentName.isPending ? "Saving..." : "Save"}
                          </button>
                          <button
                            onClick={() => {
                              setIsEditingName(false);
                              setAssessmentName(currentAssessment?.name || "");
                            }}
                            disabled={updateAssessmentName.isPending}
                            className="px-3 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="flex-1 px-3 py-2 text-sm text-gray-900 bg-gray-50 border border-gray-200 rounded-lg">
                            {currentAssessment?.name || "Untitled Assessment"}
                          </span>
                          <button
                            onClick={() => setIsEditingName(true)}
                            className="p-2 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors"
                            title="Edit assessment name"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-900 mb-2">
                        Pass Mark
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={passMark}
                          onChange={(e) => {
                            const value = e.target.value;
                            // Only allow numbers and max 3 characters
                            if (value === "" || (/^\d{1,3}$/.test(value) && parseInt(value, 10) <= 100)) {
                              setPassMark(value);
                            }
                          }}
                          placeholder="0"
                          maxLength={3}
                          className="w-16 px-2 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                        />
                        <span className="text-sm text-gray-600">%</span>
                        <span className="text-xs text-gray-600 ml-1">
                          Set the minimum percentage score required to pass. Calculated from total possible points across all blocks.
                        </span>
                      </div>
                    </div>
                    <div>
                      <label className="flex items-center gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={enableProctoring}
                          onChange={(e) => setEnableProctoring(e.target.checked)}
                          className="w-5 h-5 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                        />
                        <div className="flex-1">
                          <p className="text-sm font-medium text-gray-900">
                            Enable Video Proctoring
                          </p>
                          <p className="text-xs text-gray-600 mt-1">
                            When enabled, the assessment will use video proctoring with eye and face tracking to detect violations.
                          </p>
                        </div>
                      </label>
                    </div>
                    <div>
                      <label className="flex items-center gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={requireFullScreen}
                          onChange={(e) => setRequireFullScreen(e.target.checked)}
                          className="w-5 h-5 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                        />
                        <div className="flex-1">
                          <p className="text-sm font-medium text-gray-900">
                            Require Full Screen Mode
                          </p>
                          <p className="text-xs text-gray-600 mt-1">
                            When enabled, the assessment will automatically enter full screen mode. Exiting full screen, switching tabs, or alt-tabbing will be flagged as a violation.
                          </p>
                        </div>
                      </label>
                    </div>
                    <div>
                      <label className="flex items-center gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={requireSingleScreen}
                          onChange={(e) => setRequireSingleScreen(e.target.checked)}
                          className="w-5 h-5 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                        />
                        <div className="flex-1">
                          <p className="text-sm font-medium text-gray-900">
                            Require Single Screen
                          </p>
                          <p className="text-xs text-gray-600 mt-1">
                            When enabled, users must disconnect any secondary monitors before starting the assessment. Connecting a second screen during the assessment will be flagged as a violation.
                          </p>
                        </div>
                      </label>
                    </div>
                    <div>
                      <label className="flex items-center gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={enableAutomaticAIGrading}
                          onChange={(e) => setEnableAutomaticAIGrading(e.target.checked)}
                          className="w-5 h-5 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                        />
                        <div className="flex-1">
                          <p className="text-sm font-medium text-gray-900">
                            Enable Automatic AI Grading
                          </p>
                          <p className="text-xs text-gray-600 mt-1">
                            When enabled, blocks configured with AI review will be automatically graded using AI when submissions are received. Manual override of scores is always available.
                          </p>
                        </div>
                      </label>
                    </div>
                    <div className="border-t border-gray-200 pt-4">
                      <h4 className="text-sm font-semibold text-gray-900 mb-3">Liveness Verification</h4>
                      <div className="space-y-4">
                        <div>
                          <label className="flex items-center gap-3 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={enableLivenessCheck}
                              onChange={(e) => setEnableLivenessCheck(e.target.checked)}
                              className="w-5 h-5 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                            />
                            <div className="flex-1">
                              <p className="text-sm font-medium text-gray-900">
                                Enable Liveness Check
                              </p>
                              <p className="text-xs text-gray-600 mt-1">
                                When enabled, users must pass a liveness verification before starting the assessment. This verifies they are a real person using facial analysis.
                              </p>
                            </div>
                          </label>
                        </div>
                        {enableLivenessCheck && (
                          <>
                            <div>
                              <label className="block text-sm font-medium text-gray-900 mb-2">
                                Maximum Attempts
                              </label>
                              <input
                                type="number"
                                value={livenessMaxAttempts}
                                onChange={(e) => {
                                  const value = e.target.value;
                                  if (value === "" || (/^\d+$/.test(value) && parseInt(value, 10) >= 1 && parseInt(value, 10) <= 10)) {
                                    setLivenessMaxAttempts(value);
                                  }
                                }}
                                min="1"
                                max="10"
                                className="w-24 px-2 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                              />
                              <p className="text-xs text-gray-600 mt-1">
                                Number of liveness check attempts allowed before requiring admin approval (1-10).
                              </p>
                            </div>
                            <div>
                              <label className="block text-sm font-medium text-gray-900 mb-2">
                                Pass Threshold
                              </label>
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                max="1"
                                value={livenessPassThreshold}
                                onChange={(e) => {
                                  const value = e.target.value;
                                  if (value === "" || (/^\d*\.?\d*$/.test(value) && parseFloat(value) >= 0 && parseFloat(value) <= 1)) {
                                    setLivenessPassThreshold(value);
                                  }
                                }}
                                className="w-24 px-2 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                              />
                              <p className="text-xs text-gray-600 mt-1">
                                Minimum score required to pass liveness check (0.0-1.0). Higher values are more strict.
                              </p>
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    {/* User Access Management */}
                    <div className="pt-4 border-t border-gray-200">
                      <label className="block text-sm font-medium text-gray-900 mb-3">
                        User Access (Editors & Viewers)
                      </label>
                      <p className="text-xs text-gray-600 mb-3">
                        Owners and Admins have access to all assessments by default. Grant explicit access to Editors and Viewers below.
                      </p>
                      
                      {/* Users with access */}
                      {assessmentPermissions.length > 0 && (
                        <div className="mb-4">
                          <p className="text-xs font-medium text-gray-700 mb-2">Users with access ({assessmentPermissions.length}):</p>
                          <div className="space-y-2">
                            {assessmentPermissions.map((perm: any) => {
                              const user = perm.user;
                              return user ? (
                                <div key={perm.id} className="flex items-center justify-between p-2 bg-gray-50 rounded border border-gray-200">
                                  <div className="flex items-center gap-2">
                                    <div>
                                      <div className="text-sm font-medium text-gray-900">
                                        {user.firstName && user.lastName ? `${user.firstName} ${user.lastName}` : user.email}
                                      </div>
                                      <div className="text-xs text-gray-500">{user.email}</div>
                                    </div>
                                    <span className={`px-2 py-0.5 text-xs font-medium rounded ${
                                      user.clientRole === "editor" ? "bg-blue-100 text-blue-800" : "bg-gray-100 text-gray-800"
                                    }`}>
                                      {user.clientRole === "editor" ? "Editor" : "Viewer"}
                                    </span>
                                  </div>
                                  <button
                                    onClick={() => revokeAccess.mutate({ userId: user.id, permissionId: perm.id })}
                                    disabled={revokeAccess.isPending}
                                    className="text-red-600 hover:text-red-800 p-1 disabled:opacity-50"
                                    title="Revoke access"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : null;
                            })}
                          </div>
                        </div>
                      )}

                      {/* Grant access to new users */}
                      {usersWithoutAccess.length > 0 && (
                        <div>
                          <p className="text-xs font-medium text-gray-700 mb-2">Grant access to:</p>
                          <div className="space-y-2 max-h-40 overflow-y-auto">
                            {usersWithoutAccess.map((user) => (
                              <div key={user.id} className="flex items-center justify-between p-2 bg-white rounded border border-gray-200">
                                <div className="flex items-center gap-2">
                                  <div>
                                    <div className="text-sm font-medium text-gray-900">
                                      {user.firstName && user.lastName ? `${user.firstName} ${user.lastName}` : user.email}
                                    </div>
                                    <div className="text-xs text-gray-500">{user.email}</div>
                                  </div>
                                  <span className={`px-2 py-0.5 text-xs font-medium rounded ${
                                    user.clientRole === "editor" ? "bg-blue-100 text-blue-800" : "bg-gray-100 text-gray-800"
                                  }`}>
                                    {user.clientRole === "editor" ? "Editor" : "Viewer"}
                                  </span>
                                </div>
                                <button
                                  onClick={() => grantAccess.mutate(user.id)}
                                  disabled={grantAccess.isPending}
                                  className="flex items-center gap-1 px-3 py-1 text-xs font-medium text-blue-600 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  <UserPlus className="w-3 h-3" />
                                  Grant Access
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {editorsAndViewers.length === 0 && (
                        <p className="text-xs text-gray-500 italic">No Editors or Viewers found. Only Editors and Viewers need explicit assessment permissions.</p>
                      )}
                    </div>
                  </div>
                )}

        <div className="flex gap-3 justify-end mt-6">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={updateSettings.isPending}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {updateSettings.isPending ? "Saving..." : "Save Settings"}
          </button>
        </div>
      </div>

      {/* Alert Modal */}
      {alert && (
        <AlertModal
          isOpen={!!alert}
          onClose={() => setAlert(null)}
          message={alert.message}
          variant={alert.variant || "info"}
        />
      )}
    </div>
  );
}

