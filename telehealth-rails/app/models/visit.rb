# One visit, as kept in Rails.cache (a hash there). Times are milliseconds
# since 1970.
#
# state: scheduled (the patient is not here), waiting (in the waiting room),
# admitted (the clinician let them in), finished (End visit; the link is dead).
#
# patient_session: the session that may use the visit, from the newest
# opening of the link. seen_at: when the waiting page last asked; the patient
# leaves the waiting room when it stops asking. started_at and finished_at
# come from the room.started and room.finished webhooks, when they are set up.
Visit = Struct.new(:id, :room, :patient_name, :state, :created_at, :patient_session, :seen_at, :started_at,
                   :finished_at, keyword_init: true) do
  def with(**changes) = Visit.new(**to_h, **changes)

  # What the clinic's lobby shows.
  def for_clinic
    { id:, patientName: patient_name, state:, startedAt: started_at, finishedAt: finished_at }
  end
end
