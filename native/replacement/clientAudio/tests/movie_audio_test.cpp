// Offline test of the wasm movie-audio hooks in GameAudio (no device; GameAudio::start(true)).
// Build on the host with -DSWG_MOVIE_AUDIO_HOOKS; on wasm the hooks are always present.
#include "GameAudio.h"
#include <cmath>
#include <cstdio>
#include <vector>
static int failures = 0;
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); ++failures; } } while (0)
static const double pi = 3.14159265358979323846;

// 1 kHz tone at 44100 Hz stereo, amplitude 0.5 left / 0.25 right, written in 4096-sample buffers.
static int writeTone(void *h, int frames, int &t)
{
    int ok = 0;
    std::vector<short> buf(4096);
    for (int done = 0; done < frames; done += 2048)
    {
        for (int i = 0; i < 2048; ++i, ++t)
        {
            double s = sin(2*pi*1000*t/44100.0);
            buf[2*i] = short(lrint(16384*s));
            buf[2*i+1] = short(lrint(8192*s));
        }
        ok += swg_movie_audio_write(h, buf.data(), 4096);
    }
    return ok;
}
static void rms(int frames, double &l, double &r)
{
    std::vector<float> pcm(frames*2);
    GameAudio::mix(pcm.data(), frames);
    l = r = 0;
    for (int i = 0; i < frames; ++i) { l += pcm[2*i]*pcm[2*i]; r += pcm[2*i+1]*pcm[2*i+1]; }
    l = sqrt(l/frames); r = sqrt(r/frames);
}
int main()
{
    HDIGDRIVER driver = GameAudio::start(true);
    CHECK(driver);
    CHECK(!swg_movie_audio_open(44100, 3));
    void *h = swg_movie_audio_open(44100, 2);
    CHECK(h);
    int t = 0;
    double l, r;
    std::vector<short> big(4098);
    CHECK(swg_movie_audio_write(h, big.data(), 4098) == 0);   // over the 4096-sample limit
    CHECK(swg_movie_audio_write(h, big.data(), 3) == 0);      // not whole stereo frames

    // Level and resampling: 1 s of tone at 44.1 kHz becomes ~48000 output frames at unity gain.
    CHECK(writeTone(h, 44100 - 44100 % 2048, t) == 21);
    rms(4800, l, r);
    printf("tone rms L=%.4f R=%.4f (expect %.4f/%.4f)\n", l, r, 0.5/sqrt(2.0), 0.25/sqrt(2.0));
    CHECK(fabs(l - 0.5/sqrt(2.0)) < 0.005 && fabs(r - 0.25/sqrt(2.0)) < 0.005);

    // Game voice volumes never reach the stream: a game voice at volume 0 coexists unchanged.
    HSAMPLE v = AIL_allocate_sample_handle(driver);
    AIL_set_sample_volume_levels(v, 0, 0);
    rms(4800, l, r);
    CHECK(fabs(l - 0.5/sqrt(2.0)) < 0.005);
    AIL_release_sample_handle(v);

    // Pause holds the queue (silence, nothing consumed); unpause resumes.
    swg_movie_audio_pause(h, 1);
    rms(48000, l, r);
    CHECK(l == 0 && r == 0);
    swg_movie_audio_pause(h, 0);
    rms(4800, l, r);
    CHECK(l > 0.3);

    // Reset discards everything: silence until new data arrives.
    swg_movie_audio_reset(h);
    rms(4800, l, r);
    CHECK(l == 0 && r == 0);

    // Drop-on-full: capacity is 128 x 4096 samples; the 129th write is dropped.
    int accepted = 0;
    for (int i = 0; i < 129; ++i) accepted += writeTone(h, 2048, t);
    printf("accepted %d of 129 full buffers\n", accepted);
    CHECK(accepted == 128);
    rms(4800, l, r);                                  // drain ~4400 input samples, then there is room again
    CHECK(writeTone(h, 2048, t) == 1);

    // Running dry outputs silence (no stale repeat).
    swg_movie_audio_reset(h);
    CHECK(writeTone(h, 2048, t) == 1);
    rms(4096, l, r);                                  // ~2229 frames of tone, then silence
    rms(4096, l, r);
    CHECK(l == 0 && r == 0);

    // Mono is centred on both channels.
    void *m = swg_movie_audio_open(22050, 1);
    std::vector<short> mono(4096, 8192);
    swg_movie_audio_reset(h);
    CHECK(swg_movie_audio_write(m, mono.data(), 4096) == 1);
    rms(1024, l, r);
    CHECK(fabs(l - 0.25) < 1e-4 && fabs(r - 0.25) < 1e-4);
    swg_movie_audio_close(m);

    // Streams survive GameAudio shutdown/restart; close afterwards is safe.
    GameAudio::shutdown();
    CHECK(swg_movie_audio_write(h, mono.data(), 4096) == 1);
    swg_movie_audio_close(h);
    swg_movie_audio_close(nullptr);
    puts(failures ? "movie audio FAILED" : "Movie audio level, resample, pause, reset, drop-on-full, underrun and mono passed");
    return failures != 0;
}
