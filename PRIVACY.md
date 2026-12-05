# Holdout privacy policy

Last updated: 5 December 2026

Holdout is a Forge app for Confluence and Jira. It runs entirely on Atlassian's Forge platform. It has no servers of its own and does not send data outside Atlassian Cloud.

## What Holdout reads

- The body of Confluence pages, to decide whether a page reports an experiment and to run the integrity checks.
- Attachments named like `split.csv` or `manifest.csv` on those pages, to measure train/test overlap.
- Jira projects, issue types and the issues Holdout itself created, to file findings and follow up on them.
- The owners and contributors of an experiment page, from Teamwork Graph, to show who is behind the experiment and to assign the Jira issues it files to the page owner. These are read when needed and are not stored.

All reads respect the permissions of the person using the app. Automatic audits on page events run as the app, and their results are only shown to people who can see the page.

## What Holdout stores

Holdout stores the following in Forge storage inside your site's installation, and as a property on Jira issues it created:

- audit results: page ID, page title, page version, score, grade and findings, including the short evidence sentence each finding quotes;
- a short history of scores per page;
- links between findings and the Jira issues filed for them;
- app settings (automatic audits on or off, default Jira project).

Holdout does not store names, email addresses, account IDs or any other personal data.

## Retention and deletion

Data stays in your site's Forge storage until the app is uninstalled. Uninstalling Holdout removes its Forge storage, as described in Atlassian's Forge documentation. Jira issues Holdout created remain in Jira and can be deleted like any other issue.

## Third parties

Holdout shares no data with third parties. Its Rovo agent runs on Atlassian Rovo and is subject to Atlassian's own terms.

## Contact

Questions: open an issue at https://github.com/agarwalpranay02/holdout/issues.
