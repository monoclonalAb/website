# make            build the site into out/
# make serve      build it, show it at http://localhost:4000 (or the next free port) with its
#                 comments, and build it again on every save; PORTS="4000 4002-4005" to pick
#                 from specific ports, PORT=4010 to start from another, or DELAY=400 to add
#                 a per-request network delay in ms (with production-like caching)
# make check      what CI runs: shellcheck, a syntax check of the functions in
#                 api/, the docs check and a build
# make daily      start today's Leetcode entry; DATE=2026-09-14 for another day
# make photos     add photos to About: ADD="~/Pictures/IMG_1234.heic", or
#                 STACK="..." to stack them with the last photo, for one event
# make covers     ready the book covers saved in public/books/
# make comments   approve or delete the comments waiting under blog posts;
#                 PREVIEW=1 for the test ones
# make announce   email a blog post to everyone subscribed, once it's live:
#                 POST=group-theory; PREVIEW=1 for the test list
# make subscribers  list who is subscribed to those emails; PREVIEW=1 for
#                 the test list

.PHONY: site serve check docs daily photos covers comments announce subscribers clean

site:
	./build.sh

serve:
	DELAY="$(DELAY)" scripts/serve.sh $(if $(PORTS),$(PORTS),$(if $(filter command line,$(origin PORT)),$(PORT)-))

check:
	shellcheck build.sh scripts/*.sh
	node --check api/_shared.mjs
	node --check api/comments.mjs
	node --check api/subscribe.mjs
	scripts/check-docs.sh
	./build.sh

docs:
	scripts/check-docs.sh

daily:
	scripts/daily.sh $(DATE)

photos:
	scripts/photos.sh $(ADD) $(if $(STACK),--stack $(STACK))

covers:
	scripts/covers.sh

comments:
	scripts/comments.sh $(if $(PREVIEW),--preview)

announce:
	scripts/announce.sh $(POST) $(if $(PREVIEW),--preview)

subscribers:
	scripts/subscribers.sh $(if $(PREVIEW),--preview)

clean:
	rm -rf out
