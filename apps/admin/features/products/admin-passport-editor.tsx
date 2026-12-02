"use client";

import { useState } from "react";
import { ChevronDown, MapPin, Plus, Tag, Trash2 } from "lucide-react";
import {
  BEFORE_RAD_STAGES,
  type ArtworkPassport,
  type BeforeRadFrame,
  type BeforeRadStageId,
  type LocalizedText,
  type PassportPhoto,
  type PassportPlace,
  type PassportTransfer,
  type WorkMark,
} from "@rad/types";
import { Field } from "../../components/admin-dialog";
import { Button } from "@rad/ui";
import type { AdminProduct } from "../../lib/admin-data";

const STAGE_LABEL: Record<BeforeRadStageId, string> = {
  idea: "ایده",
  hand: "دست",
  material: "ماده",
  rad: "رَد",
};

const emptyLocalized = (): LocalizedText => ({ fa: "", en: "" });

const emptyPassport = (): ArtworkPassport => ({
  dateCreated: null,
  city: emptyLocalized(),
  construction: [],
  unexpectedChanges: undefined,
  whereabouts: { current: emptyLocalized(), trail: [] },
  beforeRad: [],
});

function framesWithAllStages(frames: BeforeRadFrame[] = []): BeforeRadFrame[] {
  return BEFORE_RAD_STAGES.map(
    (id) =>
      frames.find((frame) => frame.id === id) ?? {
        id,
        color: "#73766d",
        accent: "#ddd2bb",
      },
  );
}

/** A labeled <select> of the product's already-uploaded images, by src — no separate upload path for Passport photos. */
function ImagePicker({
  images,
  value,
  onChange,
  label,
}: {
  images: AdminProduct["images"];
  value: string | undefined;
  onChange: (src: string | undefined) => void;
  label: string;
}) {
  const withSrc = images.filter(
    (image): image is typeof image & { src: string } => Boolean(image.src),
  );
  return (
    <Field label={label}>
      <select
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value || undefined)}
      >
        <option value="">بدون عکس</option>
        {withSrc.map((image, index) => (
          <option key={image.src} value={image.src}>
            عکس {index + 1}
          </option>
        ))}
        {value && !withSrc.some((image) => image.src === value) ? (
          <option value={value}>عکس فعلی</option>
        ) : null}
      </select>
      {value ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={value}
          alt=""
          className="passport-editor-thumb"
          loading="lazy"
        />
      ) : null}
    </Field>
  );
}

function LocalizedFields({
  value,
  onChange,
  labelFa,
  labelEn,
  multiline = false,
}: {
  value: LocalizedText;
  onChange: (next: LocalizedText) => void;
  labelFa: string;
  labelEn: string;
  multiline?: boolean;
}) {
  const Control = multiline ? "textarea" : "input";
  return (
    <div className="form-grid">
      <Field label={labelFa}>
        <Control
          value={value.fa}
          onChange={(event) => onChange({ ...value, fa: event.target.value })}
        />
      </Field>
      <Field label={labelEn}>
        <Control
          dir="ltr"
          value={value.en}
          onChange={(event) => onChange({ ...value, en: event.target.value })}
        />
      </Field>
    </div>
  );
}

function RemovableRow({
  children,
  onRemove,
}: {
  children: React.ReactNode;
  onRemove: () => void;
}) {
  return (
    <div className="passport-editor-row">
      <div className="passport-editor-row-body">{children}</div>
      <Button
        type="button"
        variant="ghost"
        shape="icon"
        onClick={onRemove}
        aria-label="حذف"
      >
        <Trash2 />
      </Button>
    </div>
  );
}

export function PassportEditor({
  draft,
  setDraft,
  locked,
}: {
  draft: AdminProduct;
  setDraft: (updater: (item: AdminProduct) => AdminProduct) => void;
  locked: boolean;
}) {
  const passport = draft.passport ?? emptyPassport();
  // Some older records predate the complete whereabouts shape. Normalize at
  // the editor boundary so opening them is safe and saving one field keeps
  // every other saved Passport field intact.
  const whereabouts = passport.whereabouts ?? emptyPassport().whereabouts;
  const currentWhereabouts = whereabouts.current ?? emptyLocalized();
  const update = (patch: Partial<ArtworkPassport>) =>
    setDraft((item) => ({
      ...item,
      passport: { ...(item.passport ?? emptyPassport()), ...patch },
    }));
  const stages = framesWithAllStages(passport.beforeRad);
  const [marksPreview, setMarksPreview] = useState(true);

  const setStage = (id: BeforeRadStageId, patch: Partial<BeforeRadFrame>) =>
    update({
      beforeRad: stages.map((frame) =>
        frame.id === id ? { ...frame, ...patch } : frame,
      ),
    });

  const construction = passport.construction ?? [];
  const setConstruction = (next: PassportPhoto[]) =>
    update({ construction: next });

  const trail = Array.isArray(whereabouts.trail) ? whereabouts.trail : [];
  const setTrail = (next: PassportPlace[]) =>
    update({ whereabouts: { ...whereabouts, trail: next } });

  const transfers = passport.transfers ?? [];
  const setTransfers = (next: PassportTransfer[]) =>
    update({ transfers: next });

  const marks = passport.marks ?? [];
  const setMarks = (next: WorkMark[]) => update({ marks: next });
  const markImage = draft.images.find((image) => image.src)?.src;

  return (
    <details className="editor-accordion" id="section-passport">
      <summary>
        <Tag />
        گذرنامهٔ رَد
        <ChevronDown className="accordion-chevron" />
      </summary>
      <div className="editor-accordion-body">
        <p>
          این بخش جدا از توضیحات اصلی اثر است و دقیقاً همان چیزی را نشان می‌دهد
          که در گذرنامهٔ عمومی این رَد دیده می‌شود. فیلدهای خالی در صفحهٔ عمومی
          نمایش داده نمی‌شوند؛ هرگز متنی جایگزین ساخته نمی‌شود.
        </p>

        <fieldset className="editor-fields" disabled={locked}>
          <h3>مراحل پیش از رَد</h3>
          <p className="passport-editor-hint">
            برای هر مرحله فقط عکس‌های واقعی ساخت را انتخاب کنید؛ هرگز عکس اثر
            تمام‌شده را به‌جای عکس مرحلهٔ ساخت نگذارید.
          </p>
          {stages.map((frame) => (
            <div className="passport-editor-stage" key={frame.id}>
              <h4>{STAGE_LABEL[frame.id]}</h4>
              <ImagePicker
                images={draft.images}
                value={frame.src}
                onChange={(src) => setStage(frame.id, { src })}
                label="عکس این مرحله"
              />
              <LocalizedFields
                value={frame.caption ?? emptyLocalized()}
                onChange={(caption) =>
                  setStage(frame.id, {
                    caption: caption.fa || caption.en ? caption : undefined,
                  })
                }
                labelFa="توضیح (فارسی)"
                labelEn="توضیح (انگلیسی)"
              />
            </div>
          ))}
        </fieldset>

        <fieldset className="editor-fields" disabled={locked}>
          <h3>دفتر ساخت</h3>
          <p className="passport-editor-hint">
            عکس‌های واقعی از روند ساخت، به ترتیب.
          </p>
          <ImagePicker
            images={draft.images}
            value={passport.firstSketch?.src}
            onChange={(src) =>
              update({
                firstSketch: src
                  ? {
                      src,
                      note: passport.firstSketch?.note ?? emptyLocalized(),
                    }
                  : undefined,
              })
            }
            label="طرح اولیه"
          />
          {passport.firstSketch ? (
            <LocalizedFields
              value={passport.firstSketch.note}
              onChange={(note) =>
                update({ firstSketch: { ...passport.firstSketch!, note } })
              }
              labelFa="توضیح طرح اولیه (فارسی)"
              labelEn="توضیح طرح اولیه (انگلیسی)"
            />
          ) : null}

          {construction.map((photo, index) => (
            <RemovableRow
              key={index}
              onRemove={() =>
                setConstruction(construction.filter((_, i) => i !== index))
              }
            >
              <ImagePicker
                images={draft.images}
                value={photo.src}
                onChange={(src) =>
                  setConstruction(
                    construction.map((item, i) =>
                      i === index ? { ...item, src: src ?? "" } : item,
                    ),
                  )
                }
                label={`عکس دفتر ساخت ${index + 1}`}
              />
              <LocalizedFields
                value={photo.note}
                onChange={(note) =>
                  setConstruction(
                    construction.map((item, i) =>
                      i === index ? { ...item, note } : item,
                    ),
                  )
                }
                labelFa="توضیح (فارسی)"
                labelEn="توضیح (انگلیسی)"
              />
            </RemovableRow>
          ))}
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              setConstruction([
                ...construction,
                { src: "", note: emptyLocalized() },
              ])
            }
          >
            <Plus /> افزودن عکس دفتر ساخت
          </Button>
        </fieldset>

        <fieldset className="editor-fields" disabled={locked}>
          <h3>تغییرهای غیرمنتظره</h3>
          <p className="passport-editor-hint">
            خالی بگذارید اگر چیز خاصی برای ثبت نیست؛ این بخش در صفحهٔ عمومی نشان
            داده نمی‌شود.
          </p>
          <LocalizedFields
            value={passport.unexpectedChanges ?? emptyLocalized()}
            onChange={(value) =>
              update({
                unexpectedChanges: value.fa || value.en ? value : undefined,
              })
            }
            labelFa="توضیح (فارسی)"
            labelEn="توضیح (انگلیسی)"
            multiline
          />
        </fieldset>

        <fieldset className="editor-fields" disabled={locked}>
          <h3>این رَد الان کجاست؟</h3>
          <p className="passport-editor-hint">
            فقط موقعیت و رویدادهای واقعی کارگاهی را ثبت کنید. سفارش، پرداخت و
            مالکیت رسمی از جای دیگری ثبت می‌شود و اینجا قابل تغییر نیست.
          </p>
          <LocalizedFields
            value={currentWhereabouts}
            onChange={(current) =>
              update({ whereabouts: { ...whereabouts, current } })
            }
            labelFa="موقعیت فعلی (فارسی)"
            labelEn="موقعیت فعلی (انگلیسی)"
          />
          <h4>
            <MapPin aria-hidden="true" /> مسیر
          </h4>
          {trail.map((stop, index) => (
            <RemovableRow
              key={index}
              onRemove={() => setTrail(trail.filter((_, i) => i !== index))}
            >
              <LocalizedFields
                value={stop.place}
                onChange={(place) =>
                  setTrail(
                    trail.map((item, i) =>
                      i === index ? { ...item, place } : item,
                    ),
                  )
                }
                labelFa="مکان (فارسی)"
                labelEn="مکان (انگلیسی)"
              />
              <LocalizedFields
                value={stop.note}
                onChange={(note) =>
                  setTrail(
                    trail.map((item, i) =>
                      i === index ? { ...item, note } : item,
                    ),
                  )
                }
                labelFa="توضیح (فارسی)"
                labelEn="توضیح (انگلیسی)"
              />
            </RemovableRow>
          ))}
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              setTrail([
                ...trail,
                { place: emptyLocalized(), note: emptyLocalized() },
              ])
            }
          >
            <Plus /> افزودن توقف‌گاه
          </Button>

          <h4>جابه‌جایی‌ها</h4>
          {transfers.map((transfer, index) => (
            <RemovableRow
              key={index}
              onRemove={() =>
                setTransfers(transfers.filter((_, i) => i !== index))
              }
            >
              <LocalizedFields
                value={transfer.from}
                onChange={(from) =>
                  setTransfers(
                    transfers.map((item, i) =>
                      i === index ? { ...item, from } : item,
                    ),
                  )
                }
                labelFa="از (فارسی)"
                labelEn="از (انگلیسی)"
              />
              <LocalizedFields
                value={transfer.to}
                onChange={(to) =>
                  setTransfers(
                    transfers.map((item, i) =>
                      i === index ? { ...item, to } : item,
                    ),
                  )
                }
                labelFa="به (فارسی)"
                labelEn="به (انگلیسی)"
              />
              <LocalizedFields
                value={transfer.when}
                onChange={(when) =>
                  setTransfers(
                    transfers.map((item, i) =>
                      i === index ? { ...item, when } : item,
                    ),
                  )
                }
                labelFa="زمان (فارسی)"
                labelEn="زمان (انگلیسی)"
              />
            </RemovableRow>
          ))}
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              setTransfers([
                ...transfers,
                {
                  from: emptyLocalized(),
                  to: emptyLocalized(),
                  when: emptyLocalized(),
                },
              ])
            }
          >
            <Plus /> افزودن جابه‌جایی
          </Button>
        </fieldset>

        <fieldset className="editor-fields" disabled={locked}>
          <h3>مراقبت از اثر</h3>
          <LocalizedFields
            value={draft.care ?? emptyLocalized()}
            onChange={(care) =>
              setDraft((item) => ({
                ...item,
                care: care.fa || care.en ? care : undefined,
              }))
            }
            labelFa="متن مراقبت (فارسی)"
            labelEn="متن مراقبت (انگلیسی)"
            multiline
          />
        </fieldset>

        <fieldset className="editor-fields" disabled={locked}>
          <h3>تاریخ ساخت</h3>
          <p className="passport-editor-hint">
            خالی بگذارید تا سال ثبت‌شدهٔ اثر به‌طور خودکار نمایش داده شود.
          </p>
          <LocalizedFields
            value={passport.dateCreated ?? emptyLocalized()}
            onChange={(value) =>
              update({ dateCreated: value.fa || value.en ? value : null })
            }
            labelFa="تاریخ (فارسی)"
            labelEn="تاریخ (انگلیسی)"
          />
        </fieldset>

        <fieldset className="editor-fields" disabled={locked}>
          <h3>نقطه‌های راهنما روی عکس</h3>
          <p className="passport-editor-hint">
            روی عکس کلیک کنید تا نقطهٔ تازه اضافه شود؛ موقعیت نقطه‌ها به‌صورت
            درصدی ذخیره می‌شود، نه پیکسلی، تا در هر اندازهٔ صفحه درست بماند.
          </p>
          {markImage ? (
            <WorkMarksEditor
              src={markImage}
              marks={marks}
              onChange={setMarks}
              preview={marksPreview}
            />
          ) : (
            <p className="passport-editor-hint">
              برای افزودن نقطه، ابتدا حداقل یک عکس برای اثر بارگذاری کنید.
            </p>
          )}
          {markImage ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setMarksPreview((value) => !value)}
            >
              {marksPreview ? "نمایش برای ویرایش" : "پیش‌نمایش عمومی"}
            </Button>
          ) : null}
        </fieldset>
      </div>
    </details>
  );
}

function WorkMarksEditor({
  src,
  marks,
  onChange,
  preview,
}: {
  src: string;
  marks: WorkMark[];
  onChange: (marks: WorkMark[]) => void;
  preview: boolean;
}) {
  const [open, setOpen] = useState<number | null>(null);

  const place = (event: React.MouseEvent<HTMLDivElement>) => {
    if (preview) return;
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 100;
    const y = ((event.clientY - box.top) / box.height) * 100;
    const next = [
      ...marks,
      {
        x: Math.round(x * 10) / 10,
        y: Math.round(y * 10) / 10,
        title: emptyLocalized(),
        note: emptyLocalized(),
      },
    ];
    onChange(next);
    setOpen(next.length - 1);
  };

  return (
    <div className="passport-marks-editor">
      <div
        className="passport-marks-stage"
        onClick={place}
        role={preview ? undefined : "button"}
        aria-label={preview ? undefined : "برای افزودن نقطه کلیک کنید"}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" />
        {marks.map((mark, index) => (
          <button
            key={index}
            type="button"
            className={open === index ? "is-open" : ""}
            style={{ left: `${mark.x}%`, top: `${mark.y}%` }}
            onClick={(event) => {
              event.stopPropagation();
              setOpen(open === index ? null : index);
            }}
          >
            <span>{index + 1}</span>
          </button>
        ))}
      </div>
      {!preview &&
        marks.map((mark, index) =>
          open === index ? (
            <RemovableRow
              key={index}
              onRemove={() => {
                onChange(marks.filter((_, i) => i !== index));
                setOpen(null);
              }}
            >
              <LocalizedFields
                value={mark.title}
                onChange={(title) =>
                  onChange(
                    marks.map((item, i) =>
                      i === index ? { ...item, title } : item,
                    ),
                  )
                }
                labelFa="عنوان نقطه (فارسی)"
                labelEn="عنوان نقطه (انگلیسی)"
              />
              <LocalizedFields
                value={mark.note}
                onChange={(note) =>
                  onChange(
                    marks.map((item, i) =>
                      i === index ? { ...item, note } : item,
                    ),
                  )
                }
                labelFa="توضیح نقطه (فارسی)"
                labelEn="توضیح نقطه (انگلیسی)"
                multiline
              />
            </RemovableRow>
          ) : null,
        )}
    </div>
  );
}
