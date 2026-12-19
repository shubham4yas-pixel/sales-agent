# India D2C WhatsApp Automation Pilot

The CSV contains 34 publicly sourced businesses for review. The companion JSON
records product and support source URLs, public business contact details and short
source excerpts. A WhatsApp mention can describe a notification or login and does
not establish a customer support channel. Review the cited page before relying on it.

To import, select **ClientWeb** and **India D2C WhatsApp Automation Pilot** in
SalesAgent, open **Discover → CSV Import**, upload
**india-d2c-whatsapp-pilot.csv**, and select **Import CSV & Verify Websites**.
The existing discovery job queues the records for review and checks duplicates.
Approval remains a human decision.

The local research changes add a detail view for approved prospects and a batch
action on the Approved queue. The batch handles up to 40 unscored prospects in
the selected campaign while the page remains open. It saves research and scores
individually and prepares four draft messages for prospects meeting the configured
high threshold. Drafts require explicit approval before the copy button is enabled.
The application does not send messages.

Research can use one basic Tavily search per approved prospect when configured,
then checks quotes against fetched pages from the prospect's website. It falls
back to the existing website sources when search is unavailable. Automation opportunities
are hypotheses and missing evidence is listed as unknown. The six weights are
recorded with each score. The existing tables hold the results, so no migration
is required. Website fetches or Groq calls can fail, in which case the prospect can
be retried from its detail view.

## Service configuration and costs

The app reads **SALES_AGENT_TAVILY_API_KEY** on the server. Codex's Tavily OAuth
login is separate. For production, open the SalesAgent Vercel project, then
**Settings → Environment Variables**, add the dedicated key for **Production**
and redeploy after the setting is saved. The CSV path does not require the key.

The current Tavily provider limits a job to 40 results, with at most two
sequential searches and 20 results per request. Tavily lists basic search at one
credit per request and advanced search at two. Published default API limits are
100 requests per minute for development keys and 1,000 for production keys.
Actual account limits and remaining credits depend on the key and plan.
See [Tavily credits](https://docs.tavily.com/documentation/api-credits) and
[rate limits](https://docs.tavily.com/documentation/rate-limits).

Research makes one Groq request per prospect and records token counts. The
estimate for **openai/gpt-oss-120b** uses the published standard rates of
$0.33 per million input tokens and $0.71 per million output tokens, checked
19 December 2026. Other models have no cost estimate. These are estimates, not
billing records. See [Groq model pricing](https://console.groq.com/docs/model/openai/gpt-oss-120b).
The monthly budget setting does not currently impose a hard spending cap.
