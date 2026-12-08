---
name: ugc-studio
description: Use the local Machina UGC Studio with GetHookd paid-ad references and Kie.ai image, video and music jobs. Use for Studio projects, MCP imports, quotes, generation or reviewing prior takes.
---

# UGC Studio

The dashboard, job queue and media live together on the user's computer. Use the project's configured Studio address (default http://127.0.0.1:7777). Read [local setup](../../README.md#run-the-fork) if it is offline. GET /api/projects identifies existing projects. Use the returned project key for subsequent requests. All local POST/PATCH requests require an Origin header matching the Studio URL.

## References from GetHookd

When the brief calls for paid-ad research, use the connected GetHookd MCP’s search_ads or get_ad. Reuse a supplied result. If the user supplied only the ad ID, fetch that ID directly. For search, limit the result count to the references needed. Retain original ad IDs, media URLs, advertiser, destination and source copy. Use days active and reuse as research signals. Use the offer's own evidence for claims and its own product assets for generation.

Pass the result's data array, or wrap a single ad object in an array, to POST /api/library/gethookd/import with a JSON body containing project, query and ads. To pin a chosen library item to the project, POST /api/projects/PROJECT_KEY/references with {"item_id":"gethookd:AD_ID","board":"structure"} for a video. Image boards are character and aesthetic. The dashboard also accepts imports under Research → GetHookd. Importing a result the MCP already returned avoids billing a second search. For standalone dashboard searches configure GETHOOKD_API_KEY with explore:read. Organic TikTok/Instagram and Pinterest research use the separate Apify source.

## Kie production

Use kie_model_spec and kie_pricing on the official Kie MCP to check the requested model. Standard HappyWan uses happywan/video. Platform currency is credits. User budgets may be in USD, so keep the unit explicit. The Studio model picker exposes the models its job adapter supports.

For work that belongs in a Studio project, create the script rows and reference assets in that project. Set the saved shot duration before requesting a quote because the quote reads the sequence. Quote the chosen job with POST /api/jobs/quote. For a price-only request without a project or shot, use the published MCP rate and requested duration. An example clip request is {"kind":"clip.generate","project":"PROJECT_KEY","input":{"seq_id":"SEQUENCE_ID","models":["happywan/video"]}}. Once spending is authorized, submit that job once via POST /api/jobs and poll GET /api/jobs/JOB_ID. On reopening the app, check existing jobs and takes before submitting another. The dashboard uses Kie's HTTPS API and records the job ID, takes and spending locally.

For a standalone MCP generation, use kie_submit_task with its supported model and budget fields and save the returned taskId. Resume using kie_task_status. A submission through the MCP runs independently of the Studio queue. Choose one submission route per shot. Local Studio clips can be reused across hooks and CTAs. Use actual packaging and approved product copy for brand-specific exports.

## Multiple finished videos in one project

Keep independent ads for the same offer or campaign together by default. Give each creative a titled Script clip, or several clips if it needs multiple shots. Generate and pick takes on those clips. In Montage choose **Selected clips**, enter a video title, select its clips, and choose **Build named video**. **Finished videos** lists each cut with its own preview and download. Reuse a clip across cuts or choose an existing destination to update one video. **All clips** builds one project-wide master in script order.

For automation, use a local job with `{"kind":"montage.export","project":"PROJECT_KEY","input":{"id":"creative-one","title":"Creative One","sequence_ids":["c1"]}}`. Poll the returned job ID and list the results at `GET /api/projects/PROJECT_KEY/exports`. Use a distinct stable export ID per creative. The export job renders locally using the picked takes at zero provider cost. A partial cut uses original audio and requires Speech-to-Speech to be off. Use **Save named copy** to keep an already built master.
