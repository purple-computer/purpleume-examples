# Pin npm packages by running ./bin/importmap

# One entry point per page, and the modules they share.
pin "home"
pin "interviewer"
pin "candidate"
pin "summary"
pin "call"
pin "panel"
# The browser SDK, downloaded into vendor/javascript (bin/importmap pin @purpleume/rtc@0.1.0-beta.4).
pin "@purpleume/rtc", to: "@purpleume--rtc.js" # @0.1.0-beta.4
