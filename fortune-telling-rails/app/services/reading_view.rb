# What the pages are told about a reading.
module ReadingView
  module_function

  # The reading page, for either side.
  def page(r, presences, role, now)
    seconds = Billing.together_seconds(presences, r[:ended_at] || now)
    in_room = %w[reader client].select do |who|
      presences.any? { |p| p[:identity] == who && p[:left_at].nil? && (p[:joined_at] || 0) <= now }
    end
    {
      id: r[:id],
      status: r[:status],
      clientName: r[:client_name],
      maxMinutes: r[:max_minutes],
      pricePerMinute: r[:price_per_minute],
      currency: r[:currency],
      # As the webhooks told it so far.
      togetherSeconds: seconds,
      minutesSoFar: Billing.billable_minutes(seconds, r[:max_minutes]),
      ended: ended?(r),
      endReason: r[:end_reason],
      billedMinutes: r[:billed_minutes],
      amount: r[:amount],
      inRoom: r[:ended_at].nil? ? in_room : [],
      # For a client whose payment is not finished: back to Stripe Checkout.
      checkoutUrl: role == "client" && r[:status] == "pending" ? r[:checkout_url] : nil,
      now: now
    }
  end

  # A reading in the reader's list.
  def list_item(r)
    {
      id: r[:id], status: r[:status], clientName: r[:client_name], maxMinutes: r[:max_minutes],
      createdAt: r[:created_at], ended: ended?(r), billedMinutes: r[:billed_minutes]
    }
  end

  def ended?(r) = !r[:ended_at].nil? || !%w[pending authorized].include?(r[:status])
end
