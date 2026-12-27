"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { AlertBanner } from "@/components/alert-banner";
import { readResponsePayload } from "@/lib/client-api";
import { trackDatafastGoal } from "@/lib/client-analytics";
const TASK_COLUMNS = [
    { status: "open", label: "Open" },
    { status: "in_progress", label: "In progress" },
    { status: "done", label: "Done" }
];
function CardControls({ personal, task, children }) {
    if (!personal) return children;
    return (
        <details className="mt-3 text-sm text-base-content/70">
            <summary className="cursor-pointer hover:text-primary">
                {task.dueDate ? "Due " + task.dueDate.slice(0, 10) : "Edit status or due date"}
            </summary>
            {children}
        </details>
    );
}

export function WorkspaceTaskBoard({ workspace, initialTasks, suggestedTasks, currentUserName, currentUserEmail }) {
    const [tasks, setTasks] = useState(initialTasks);
    const [project, setProject] = useState("");
    const [availableSuggestions, setAvailableSuggestions] = useState(suggestedTasks);
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [assigneeEmail, setAssigneeEmail] = useState("");
    const [dueDate, setDueDate] = useState("");
    const [sourceUpdateId, setSourceUpdateId] = useState("");
    const [selectedSuggestionId, setSelectedSuggestionId] = useState("");
    const [error, setError] = useState(null);
    const [statusMessage, setStatusMessage] = useState(null);
    const [dragTaskId, setDragTaskId] = useState(null);
    const [dropTargetStatus, setDropTargetStatus] = useState(null);
    const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
    const [isPending, setIsPending] = useState(false);
    const router = useRouter();
    useEffect(() => {
        if (workspace.isPersonal) setTasks(initialTasks);
    }, [workspace.isPersonal, initialTasks]);
    useEffect(() => {
        if (!workspace.isPersonal || isPending || dragTaskId) return;
        const refresh = () => {
            if (document.visibilityState === "visible" && !document.activeElement?.matches("select, input, textarea")) router.refresh();
        };
        const timer = window.setInterval(refresh, 30000);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [router, workspace.isPersonal, isPending, dragTaskId]);
    function startTransition(callback) {
        setIsPending(true);
        Promise.resolve().then(callback).finally(() => setIsPending(false));
    }
    const memberDirectory = useMemo(() => (workspace.activeMembers ?? workspace.currentMembers ?? workspace.members).filter((member) => member.status === "active").map((member) => ({
        email: member.email,
        name: member.email === workspace.ownerEmail
            ? workspace.ownerName
            : member.email
    })), [workspace]);
    const projects = useMemo(() => workspace.isPersonal
        ? [...new Set(tasks.map(task => task.project || "Unsorted"))].sort((a, b) => a.localeCompare(b)) : [], [tasks, workspace.isPersonal]);
    const selected = projects.includes(project) ? project : "";
    const filtered = useMemo(() => selected ? tasks.filter(task => (task.project || "Unsorted") === selected) : tasks, [tasks, selected]);
    const tasksByStatus = useMemo(() => TASK_COLUMNS.map((column) => ({
        ...column,
        tasks: filtered.filter((task) => task.status === column.status)
    })), [filtered]);
    const createTask = (payload, { closeOnSuccess = false, suggestionId = "" } = {}) => {
        setError(null);
        setStatusMessage(null);
        startTransition(async () => {
            try {
                const assignee = memberDirectory.find((member) => member.email === payload.assigneeEmail);
                const response = await fetch("/api/workspace-tasks", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        workspaceSlug: workspace.slug,
                        title: payload.title,
                        description: payload.description ?? "",
                        assigneeEmail: payload.assigneeEmail ?? "",
                        assigneeName: assignee?.name ?? "",
                        dueDate: payload.dueDate || null,
                        sourceUpdateId: payload.sourceUpdateId ?? ""
                    })
                });
                const result = await readResponsePayload(response);
                if (!response.ok) {
                    throw new Error(result.error ?? "Could not create task");
                }
                setTasks((current) => [result, ...current]);
                trackDatafastGoal("task_created", { source: suggestionId ? "update_suggestion" : "task_board", has_assignee: payload.assigneeEmail ? "yes" : "no", has_due_date: payload.dueDate ? "yes" : "no" });
                setStatusMessage("Task created successfully.");
                setTitle("");
                setDescription("");
                setAssigneeEmail("");
                setDueDate("");
                setSourceUpdateId("");
                setSelectedSuggestionId("");
                if (closeOnSuccess) {
                    setIsCreateDialogOpen(false);
                }
                if (suggestionId) {
                    setAvailableSuggestions((current) => current.filter((suggestion) => suggestion.id !== suggestionId));
                }
            }
            catch (taskError) {
                trackDatafastGoal("task_action_failed", { source: "task_board", action: "create" });
                setError(taskError instanceof Error ? taskError.message : "Could not create task");
            }
        });
    };
    const handleCreateTask = () => {
        if (!title.trim()) {
            setError("Task title is required");
            return;
        }
        createTask({
            title,
            description,
            assigneeEmail,
            dueDate,
            sourceUpdateId
        }, { closeOnSuccess: true, suggestionId: selectedSuggestionId });
    };
    const handleSuggestedTask = (suggestion) => {
        setError(null);
        setStatusMessage("Suggestion copied into the form. Review it, then create the task.");
        setTitle(suggestion.title);
        setDescription(`Imported from ${suggestion.channel} update by ${suggestion.createdByName}.`);
        setAssigneeEmail("");
        setDueDate("");
        setSourceUpdateId(suggestion.sourceUpdateId);
        setSelectedSuggestionId(suggestion.id);
    };
    const handleTaskPatch = (taskId, updates) => {
        const previousTask = tasks.find((task) => task.id === taskId);
        setError(null);
        setStatusMessage(null);
        startTransition(async () => {
            try {
                const response = await fetch(`/api/workspace-tasks/${taskId}`, {
                    method: "PATCH",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        workspaceSlug: workspace.slug,
                        ...updates
                    })
                });
                const result = await readResponsePayload(response);
                if (!response.ok) {
                    throw new Error(result.error ?? "Could not update task");
                }
                setTasks((current) => current.map((task) => (task.id === taskId ? result : task)));
                const field = updates.status !== undefined ? "status" : updates.assigneeEmail !== undefined ? "assignee" : "due_date";
                trackDatafastGoal("task_updated", { source: "task_board", field, status: result.status });
                if (result.status === "done" && previousTask?.status !== "done") trackDatafastGoal("task_completed", { source: "task_board" });
            }
            catch (taskError) {
                trackDatafastGoal("task_action_failed", { source: "task_board", action: "update" });
                setError(taskError instanceof Error ? taskError.message : "Could not update task");
            }
        });
    };
    const handleTaskDrop = (taskId, nextStatus) => {
        const taskToMove = tasks.find((task) => task.id === taskId);
        if (!taskToMove || taskToMove.status === nextStatus) {
            setDragTaskId(null);
            setDropTargetStatus(null);
            return;
        }
        setError(null);
        setStatusMessage(null);
        setTasks((current) => current.map((task) => task.id === taskId
            ? {
                ...task,
                status: nextStatus,
                completedAt: nextStatus === "done" ? new Date().toISOString() : null
            }
            : task));
        startTransition(async () => {
            try {
                const response = await fetch(`/api/workspace-tasks/${taskId}`, {
                    method: "PATCH",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        workspaceSlug: workspace.slug,
                        status: nextStatus
                    })
                });
                const result = await readResponsePayload(response);
                if (!response.ok) {
                    throw new Error(result.error ?? "Could not update task");
                }
                setTasks((current) => current.map((task) => (task.id === taskId ? result : task)));
                trackDatafastGoal("task_updated", { source: "task_board", field: "status", status: result.status });
                if (result.status === "done" && taskToMove.status !== "done") trackDatafastGoal("task_completed", { source: "task_board" });
            }
            catch (taskError) {
                trackDatafastGoal("task_action_failed", { source: "task_board", action: "update" });
                setTasks((current) => current.map((task) => task.id === taskId
                    ? {
                        ...task,
                        status: taskToMove.status,
                        completedAt: taskToMove.completedAt
                    }
                    : task));
                setError(taskError instanceof Error ? taskError.message : "Could not update task");
            }
            finally {
                setDragTaskId(null);
                setDropTargetStatus(null);
            }
        });
    };
    return (<div className="space-y-6">
      <div className="glass-panel rounded-[2rem] p-6">
        {workspace.isPersonal ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-semibold">{filtered.length} {filtered.length === 1 ? "task" : "tasks"}</h2>
              {projects.length > 1 && <select aria-label="Filter board by project" className="select select-bordered select-sm max-w-[14rem]" value={selected} onChange={event => setProject(event.target.value)}>
                <option value="">All projects</option>
                {projects.map(name => <option key={name} value={name}>{name}</option>)}
              </select>}
            </div>
            <button className="btn btn-outline btn-sm" type="button" disabled={isPending} onClick={() => router.refresh()}>Refresh board</button>
          </div>
        ) : <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="section-kicker">Task board</p>
            <h2 className="mt-2 text-3xl font-semibold text-neutral">Track work across the workspace</h2>
            <p className="mt-3 text-sm leading-7 text-base-content/70">
              Move work through the queue, adjust ownership, and keep due dates visible without leaving the board.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="rounded-full border border-base-300 bg-base-100 px-4 py-2 text-sm font-medium text-base-content/70">
              {tasks.length} {tasks.length === 1 ? "task" : "tasks"}
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setError(null);
                setStatusMessage(null);
                setIsCreateDialogOpen(true);
              }}
            >
              Create task
            </button>
          </div>
        </div>}

        {error && !isCreateDialogOpen ? <AlertBanner tone="error" className="mt-4">{error}</AlertBanner> : null}

        <div className={workspace.isPersonal ? "mt-6 grid gap-4 lg:grid-cols-3" : "mt-6 grid gap-4 xl:grid-cols-3"}>
          {tasksByStatus.map((column) => (<div key={column.status} className={`min-w-0 rounded-[1.75rem] bg-base-100 p-4 transition-colors ${dropTargetStatus === column.status ? "ring-2 ring-primary/50 bg-primary/5" : ""}`} onDragOver={(event) => {
            event.preventDefault();
            if (dragTaskId) {
                setDropTargetStatus(column.status);
            }
        }} onDragLeave={() => {
            if (dropTargetStatus === column.status) {
                setDropTargetStatus(null);
            }
        }} onDrop={(event) => {
            event.preventDefault();
            const taskId = event.dataTransfer.getData("text/task-id");
            if (taskId) {
                handleTaskDrop(taskId, column.status);
            }
        }}>
              <div className="flex items-center justify-between gap-3">
                <div className="text-lg font-semibold text-neutral">{column.label}</div>
                <div className="badge badge-outline">{column.tasks.length}</div>
              </div>

              <div className="mt-4 space-y-3">
                {column.tasks.length > 0 ? (column.tasks.map((task) => (<div key={task.id} className={`cursor-pointer rounded-[1.25rem] border border-base-300 bg-base-200/50 p-4 ${dragTaskId === task.id ? "opacity-60" : ""}`} draggable onDragStart={(event) => {
            setDragTaskId(task.id);
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/task-id", task.id);
        }} onDragEnd={() => {
            setDragTaskId(null);
            setDropTargetStatus(null);
        }}>
                      {workspace.isPersonal && task.project && <p className="mb-1 break-words text-xs font-semibold text-primary">{task.project}</p>}
                      <div className="break-words font-semibold text-neutral">{task.title}</div>
                      {!workspace.isPersonal && <div className="mt-1 text-xs uppercase tracking-[0.18em] text-base-content/50">Drag to move</div>}
                      {task.description ? <p className="mt-2 break-words text-sm leading-6 text-base-content/70">{task.description}</p> : null}

                      <CardControls personal={workspace.isPersonal} task={task}>
                      <div className="mt-3 grid gap-3">
                        <label className="form-control">
                          <div className="label py-1">
                            <span className="label-text text-xs uppercase tracking-[0.18em] text-base-content/55">Status</span>
                          </div>
                          <select className="select select-bordered select-sm" value={task.status} onChange={(event) => handleTaskPatch(task.id, {
                    status: event.target.value
                })}>
                            <option value="open">Open</option>
                            <option value="in_progress">In progress</option>
                            <option value="done">Done</option>
                          </select>
                        </label>

                        {!workspace.isPersonal && <label className="form-control">
                          <div className="label py-1">
                            <span className="label-text text-xs uppercase tracking-[0.18em] text-base-content/55">Assignee</span>
                          </div>
                          <select className="select select-bordered select-sm" value={task.assigneeEmail} onChange={(event) => {
                    const nextEmail = event.target.value;
                    const nextAssignee = memberDirectory.find((member) => member.email === nextEmail);
                    handleTaskPatch(task.id, {
                        assigneeEmail: nextEmail,
                        assigneeName: nextAssignee?.name ?? ""
                    });
                }}>
                            <option value="">Unassigned</option>
                            {memberDirectory.map((member) => (<option key={member.email} value={member.email}>
                                {member.name}
                              </option>))}
                          </select>
                        </label>}

                        <label className="form-control">
                          <div className="label py-1">
                            <span className="label-text text-xs uppercase tracking-[0.18em] text-base-content/55">Due date</span>
                          </div>
                          <input className="input input-bordered input-sm" type="date" value={task.dueDate ? task.dueDate.slice(0, 10) : ""} onChange={(event) => handleTaskPatch(task.id, {
                    dueDate: event.target.value || null
                })}/>
                        </label>
                      </div>

                      </CardControls>
                      {workspace.isPersonal ? task.sourceUpdateId && (
                        <Link href={`/dashboard/${workspace.slug}/knowledge#evidence-update-${task.sourceUpdateId}`} className="mt-3 inline-block text-sm text-primary hover:underline">View source update</Link>
                      ) : <div className="mt-3 text-xs uppercase tracking-[0.18em] text-base-content/50">
                        {task.assigneeName || task.assigneeEmail || "Unassigned"} | created by {task.createdByName}
                      </div>}
                    </div>))) : (<div className="rounded-[1.25rem] border border-dashed border-base-300 p-5 text-sm text-base-content/60">
                    No tasks in this column yet.
                  </div>)}
              </div>
            </div>))}
        </div>
      </div>

      {isCreateDialogOpen ? (
        <div className="modal modal-open" role="dialog" aria-modal="true" aria-labelledby="create-task-dialog-title">
          <div className="modal-box relative h-[calc(100dvh-2rem)] max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-7xl overflow-y-auto rounded-[2rem] bg-base-100 p-0 shadow-soft">
            <button
              type="button"
              className="btn btn-circle btn-ghost btn-sm absolute right-4 top-4 z-20"
              aria-label="Close create task dialog"
              onClick={() => {
                setError(null);
                setStatusMessage(null);
                setIsCreateDialogOpen(false);
              }}
            >
              X
            </button>

            <div className="sticky top-0 z-10 border-b border-base-300 bg-base-100/90 px-5 py-4 backdrop-blur-xl">
              <div className="pr-12">
                <div>
                  <p className="section-kicker">Create task</p>
                  <h2 id="create-task-dialog-title" className="mt-1 text-2xl font-semibold text-neutral">
                    Turn next steps into tracked work
                  </h2>
                </div>
              </div>
            </div>

            <div className="grid gap-5 p-5 lg:grid-cols-[0.9fr_1.1fr]">
              <div className="glass-panel rounded-[2rem] p-6">
                <div>
                  <p className="section-kicker">Manual task</p>
                  <h3 className="mt-2 text-3xl font-semibold text-neutral">Add a new task</h3>
                  <p className="mt-3 text-sm leading-7 text-base-content/70">
                    Create explicit tasks for owners and members so the next step does not disappear inside a long update thread.
                  </p>
                </div>

                <div className="mt-6 grid gap-3">
                  <label className="form-control">
                    <div className="label">
                      <span className="label-text">Task title</span>
                    </div>
                    <input className="input input-bordered" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Example: Send revised checklist to the facade vendor"/>
                  </label>

                  <label className="form-control">
                    <div className="label">
                      <span className="label-text">Description</span>
                    </div>
                    <textarea className="textarea textarea-bordered h-32" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Add optional context, links, or the reason this task matters."/>
                  </label>

                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="form-control">
                      <div className="label">
                        <span className="label-text">Assignee</span>
                      </div>
                      <select className="select select-bordered" value={assigneeEmail} onChange={(event) => setAssigneeEmail(event.target.value)}>
                        <option value="">Unassigned</option>
                        {memberDirectory.map((member) => (<option key={member.email} value={member.email}>
                            {member.name}
                          </option>))}
                      </select>
                    </label>

                    <label className="form-control">
                      <div className="label">
                        <span className="label-text">Due date</span>
                      </div>
                      <input className="input input-bordered" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)}/>
                    </label>
                  </div>
                </div>

                {error ? <AlertBanner tone="error" className="mt-4">{error}</AlertBanner> : null}

                {statusMessage ? <AlertBanner tone="success" className="mt-4">{statusMessage}</AlertBanner> : null}

                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <button type="button" className="btn btn-primary" onClick={handleCreateTask} disabled={isPending || !title.trim()}>
                    {isPending ? "Saving..." : "Create task"}
                  </button>
                  <div className="text-sm text-base-content/60">Logged by {currentUserName || currentUserEmail}</div>
                </div>
              </div>

              <div className="glass-panel rounded-[2rem] p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="section-kicker">Suggested tasks</p>
                    <h3 className="mt-2 text-3xl font-semibold text-neutral">Import from recent updates</h3>
                    <p className="mt-3 text-sm leading-7 text-base-content/70">
                      Convert extracted action items into tracked tasks without retyping them.
                    </p>
                  </div>
                  <div className="badge badge-outline">{availableSuggestions.length} suggestions</div>
                </div>

                <div className="mt-6 grid gap-3">
                  {availableSuggestions.length > 0 ? (availableSuggestions.map((suggestion) => (<div key={suggestion.id} className="rounded-[1.5rem] border border-base-300 bg-base-100 p-4">
                        <div className="font-semibold text-neutral">{suggestion.title}</div>
                        <div className="mt-2 text-sm text-base-content/65">
                          {suggestion.createdByName} via {suggestion.channel} | {new Date(suggestion.createdAt).toLocaleDateString()}
                        </div>
                        <button type="button" className="btn btn-outline btn-sm mt-4" onClick={() => handleSuggestedTask(suggestion)} disabled={isPending}>
                          Use this suggestion
                        </button>
                      </div>))) : (<div className="rounded-[1.5rem] border border-dashed border-base-300 bg-base-100 p-8 text-center text-sm leading-7 text-base-content/60">
                      No action suggestions yet. As updates accumulate, extracted action items will appear here for quick conversion into tasks.
                    </div>)}
                </div>
              </div>
            </div>
          </div>
          <button
            type="button"
            className="modal-backdrop"
            aria-label="Close create task dialog"
            onClick={() => {
              setError(null);
              setStatusMessage(null);
              setIsCreateDialogOpen(false);
            }}
          >
            close
          </button>
        </div>
      ) : null}
    </div>);
}

