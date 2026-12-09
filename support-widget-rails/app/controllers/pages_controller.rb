# The demo page (it stands for your customer's site) and the agent console.
class PagesController < ApplicationController
  def demo = render(layout: false)

  def agent; end
end
