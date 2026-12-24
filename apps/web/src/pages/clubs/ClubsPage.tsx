import { useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../shared/api/client";
import { assignClubHead, createClub, listClubs, removeClubHead } from "../../shared/api/clubs";
import { useAccount } from "../accounts/session";
import { QueryState } from "../../shared/ui/QueryState";
import { fieldInput, pageIntro, pageTitle, primaryButton } from "../../shared/ui/styles";

export function ClubsPage() {
  const account = useAccount(),
    cache = useQueryClient(),
    [name, setName] = useState(""),
    [description, setDescription] = useState(""),
    [studentIds, setStudentIds] = useState<Record<string, string>>({}),
    [message, setMessage] = useState("");
  const clubs = useQuery({
    queryKey: ["clubs"],
    queryFn: ({ signal }) => listClubs(signal),
    enabled: account.data?.role === "administrator",
  });
  const students = useQuery({
    queryKey: ["clubs", "students"],
    queryFn: async () => {
      const { data, response } = await apiClient.GET("/api/accounts/students", {
        params: { query: { accountStatus: "active" } },
      });
      if (!response.ok || !data) throw new Error("Could not load students.");
      return data;
    },
    enabled: account.data?.role === "administrator",
  });
  const refresh = async () => {
    await cache.invalidateQueries({ queryKey: ["clubs"] });
  };
  const create = useMutation({
    mutationFn: createClub,
    onSuccess: refresh,
    onError: (e) => setMessage(e.message),
  });
  const assign = useMutation({
    mutationFn: ({ id, studentId }: { id: string; studentId: string }) =>
      assignClubHead(id, studentId),
    onSuccess: refresh,
    onError: (e) => setMessage(e.message),
  });
  const remove = useMutation({
    mutationFn: removeClubHead,
    onSuccess: refresh,
    onError: (e) => setMessage(e.message),
  });
  if (account.isPending || account.isError)
    return (
      <QueryState
        pending={account.isPending}
        error={account.isError}
        retry={() => account.refetch()}
      />
    );
  if (account.data?.role !== "administrator") return <Navigate to="/" replace />;
  function submit(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    create.mutate(
      { name, description },
      {
        onSuccess: () => {
          setName("");
          setDescription("");
          setMessage("Club created.");
        },
      },
    );
  }
  return (
    <div className="mx-auto max-w-[1280px]">
      <header className={pageIntro}>
        <h1 className={pageTitle}>Clubs</h1>
      </header>
      <p className="mb-6 text-sm text-muted">
        Create clubs and assign one active student as each club’s head.
      </p>
      <form
        onSubmit={submit}
        className="mb-8 grid gap-4 border-b border-line pb-6 sm:grid-cols-[1fr_2fr_auto] sm:items-end"
      >
        <label className="text-sm">
          Club name
          <input
            className={fieldInput}
            required
            minLength={2}
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="text-sm">
          Description
          <input
            className={fieldInput}
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <button className={primaryButton} disabled={create.isPending}>
          Create club
        </button>
      </form>
      {message && (
        <p role="status" className="mb-4 text-sm">
          {message}
        </p>
      )}
      <QueryState
        pending={clubs.isPending || students.isPending}
        error={clubs.isError || students.isError}
        retry={() => {
          void clubs.refetch();
          void students.refetch();
        }}
      />
      {clubs.data && students.data && (
        <ul className="divide-y divide-line border-y border-line">
          {clubs.data.map((club) => (
            <li
              key={club.id}
              className="grid min-w-0 gap-4 py-5 md:grid-cols-[minmax(0,1fr)_minmax(280px,1fr)] md:items-center"
            >
              <div className="min-w-0">
                <h2 className="font-semibold text-ink">{club.name}</h2>
                {club.description && <p className="mt-1 text-sm text-muted">{club.description}</p>}
                <p className="mt-2 text-sm">
                  {club.clubHeadName ? (
                    <>
                      Club head: {club.clubHeadName}{" "}
                      <span className="text-muted">({club.clubHeadStudentId})</span>
                    </>
                  ) : (
                    <span className="text-muted">No club head assigned</span>
                  )}
                </p>
              </div>
              <div className="flex min-w-0 flex-wrap items-end gap-2">
                <label className="min-w-[200px] flex-1 text-sm">
                  Assign student
                  <select
                    className={fieldInput}
                    value={studentIds[club.id] ?? ""}
                    onChange={(e) => setStudentIds((v) => ({ ...v, [club.id]: e.target.value }))}
                  >
                    <option value="">Choose a student</option>
                    {students.data.map((student) => (
                      <option key={student.id} value={student.studentId ?? ""}>
                        {student.fullName} · {student.studentId} · {student.studentType}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className={primaryButton}
                  disabled={!studentIds[club.id] || assign.isPending}
                  onClick={() => assign.mutate({ id: club.id, studentId: studentIds[club.id]! })}
                >
                  Assign head
                </button>
                {club.clubHeadUserId && (
                  <button
                    className="min-h-11 px-3 text-sm text-secondary underline"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(club.id)}
                  >
                    Remove head
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
